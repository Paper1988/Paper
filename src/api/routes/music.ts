import { loadOwnedPlaylist } from '@/Systems/Music/DashboardPlaylist.js'
import { musicMetrics } from '../../Systems/Music/MusicMetrics.js'
import { registerPlaylistEditor } from './playlistEditor.js'
import { registerPlaybackRoutes } from './playback.js'
import {
    musicTrace,
    requestId,
    MusicFailure,
    assertPlayback,
    seekLatest,
    stalePlayback,
    timedOut
} from '@/Systems/Music/MusicOperation.js'
import { MusicController } from '@/Systems/Music/MusicController.js'
import { recommendations } from '@/Systems/Music/interactions/Search.js'
import { saveSong, createList } from '@/Systems/Music/interactions/Library.js'
import Playlist from '@/Structures/Schemas/Playlist.js'
import { type Action, applyAction } from '@/Systems/Music/MusicActions.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { changeVolume } from '@/Systems/Music/MusicVolume.js'
import type { MusicPlayerSnapshot } from '@/Systems/Music/types.js'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { ChannelType } from 'discord.js'
import { lyricsService } from '@/Systems/Music/LyricsService.js'
import { MusicRepository } from '@/Systems/Music/MusicRepository.js'
import { authorizeMusicRequest, authorizeGuildMember, getGuildMember } from '../authorization.js'
import type { RateLimit } from '../rateLimit.js'

export function registerMusicRoutes(
    fastify: FastifyInstance,
    client: PaperClient,
    rateLimit: RateLimit
) {
    fastify.addHook('onRequest', (request, reply, done) => {
        if (!request.url.startsWith('/api/guilds/') || !request.url.includes('/music/')) {
            return done()
        }
        const id = requestId(request.headers['x-request-id'])
        reply.header('x-request-id', id)
        musicTrace.run({ id, started: Date.now(), nodeMs: 0 }, done)
    })
    fastify.addHook('onResponse', async (request, reply) => {
        const trace = musicTrace.getStore()
        if (!trace) return
        trace.finished = true
        if (!request.routeOptions.url?.endsWith('/events')) {
            musicMetrics.record(
                reply.statusCode,
                Date.now() - trace.started,
                trace.nodeMs,
                trace.queueMs ?? 0
            )
        }
    })
    fastify.addHook('preSerialization', async (request, reply, payload) => {
        if (
            !request.routeOptions.url?.includes('/music/') ||
            reply.statusCode < 400 ||
            !payload ||
            typeof payload !== 'object' ||
            'code' in payload
        ) {
            return payload
        }
        const codes: Record<number, string> = {
            400: 'INVALID_REQUEST',
            401: 'UNAUTHORIZED',
            403: 'MUSIC_FORBIDDEN',
            404: 'MUSIC_NOT_FOUND',
            409: 'PLAYBACK_CONFLICT',
            429: 'RATE_LIMITED',
            502: 'PROVIDER_FAILED',
            503: 'PLAYER_UNAVAILABLE',
            504: 'PLAYER_TIMEOUT'
        }
        return { ...payload, code: codes[reply.statusCode] ?? 'MUSIC_ERROR' }
    })
    const failure = (reply: FastifyReply, error: MusicFailure) =>
        reply.code(error.status).send({ code: error.code, message: error.message })

    type GuildPlayback = {
        tracks: Record<string, { title: string; author: string; thumbnail?: string }>
        playingGuildIds: string[]
        pausedGuildIds: string[]
    }
    const playingGuildCache = new Map<string, { expiresAt: number; playback: GuildPlayback }>()
    const playingGuildRequests = new Map<string, Promise<GuildPlayback>>()

    type MusicParams = { Params: { guildId: string } }
    type MusicLyricsParams = {
        Params: { guildId: string }
        Querystring: { index?: string; url?: string; playbackId?: string }
    }
    const getPlayer = (guildId: string) =>
        client.musicManager?.getPlayer(guildId) ?? Promise.resolve(null)
    registerPlaylistEditor(fastify, client, rateLimit)
    const musicLimit = () => rateLimit(30, 60_000)

    const controlStatus = (latest: MusicPlayerSnapshot) => ({
        ok: true,
        playbackId: latest.playbackId.description,
        playing: latest.playing || latest.paused,
        paused: latest.paused,
        position: latest.position ?? 0,
        volume: latest.volume,
        repeatMode: latest.loop,
        stayConnected: latest.stayConnected,
        autoPlay: latest.autoPlay
    })

    // Older clients still use one route per action. Revalidate inside the
    // same guild queue as /control, including requests without a playback ID.
    const legacyAction = async (
        request: FastifyRequest,
        reply: FastifyReply,
        player: MusicPlayerSnapshot,
        action: Action,
        value?: unknown
    ) => {
        const { guildId } = player
        try {
            assertPlayback(player, (request.body as { playbackId?: unknown })?.playbackId)
            const applied = await client.musicSessions.runExclusive(guildId, async () => {
                const scope = ['pause', 'resume', 'skip'].includes(action) ? 'track' : 'player'
                const access = await authorizeMusicRequest(client, request, reply, guildId, scope)
                if (!access) return false
                const live = access.player
                if (
                    !live ||
                    live.playbackId !== player.playbackId ||
                    !client.musicManager!.isCurrent(player)
                ) {
                    throw stalePlayback()
                }
                await applyAction(client, live, action, value)
                return true
            })
            if (applied && !['disconnect', 'stop', 'skip', 'previous'].includes(action)) {
                MusicController.requestRefresh(player, client)
            }
            return applied
        } catch (error) {
            if (error instanceof MusicFailure) failure(reply, error)
            else if (error instanceof Error && error.name === 'TimeoutError') {
                failure(reply, timedOut())
            } else throw error
            return false
        }
    }

    const updateVolume = async (
        request: FastifyRequest,
        reply: FastifyReply,
        guildId: string,
        value: unknown,
        includeStatus = false
    ) => {
        const member = await getGuildMember(client, request, reply, guildId)
        if (!member) return
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
            return reply.code(400).send({ message: '音量必須介於 0% 到 100%。' })
        }
        const expected = (request.body as { playbackId?: unknown })?.playbackId
        if (expected !== undefined && typeof expected !== 'string') {
            return reply.code(400).send({ code: 'INVALID_PLAYBACK', message: '播放識別碼無效。' })
        }
        const result = await changeVolume(client, member, value, false, expected)
        if (!result.ok) {
            return reply.code(result.status).send({
                code: result.status === 409 ? 'STALE_PLAYBACK' : 'VOLUME_FAILED',
                message: result.message
            })
        }
        MusicController.requestRefresh(result.player, client)
        if (includeStatus) {
            const latest = await getPlayer(guildId)
            return reply.send(controlStatus(latest ?? { ...result.player, volume: value }))
        }
        return reply.send({ ok: true, volume: value })
    }

    // Batch playback status so the dashboard does not poll every guild queue.
    fastify.get(
        '/api/music/servers',
        {
            config: { rateLimit: { max: 30, timeWindow: 60_000 } },
            preHandler: rateLimit(30, 60_000)
        },
        async (request, reply) => {
            const userId = request.headers['x-discord-id']
            if (typeof userId !== 'string' || !/^\d{17,20}$/.test(userId)) {
                return reply.code(401).send({ message: '使用者身分無效或缺失' })
            }
            if (!client.isReady()) {
                return reply.code(503).send({ message: '機器人尚未上線' })
            }

            const now = Date.now()
            const cached = playingGuildCache.get(userId)
            if (cached && cached.expiresAt > now) {
                return reply.send(cached.playback)
            }
            if (cached) playingGuildCache.delete(userId)

            let guildRequest = playingGuildRequests.get(userId)
            if (!guildRequest) {
                guildRequest = (async () => {
                    const guilds = [...client.guilds.cache.values()]
                    const results: Array<string | null> = new Array(guilds.length).fill(null)
                    const paused = new Set<string>()
                    const tracks: GuildPlayback['tracks'] = {}
                    let nextIndex = 0

                    const worker = async () => {
                        while (true) {
                            const index = nextIndex++
                            if (index >= guilds.length) return

                            const guild = guilds[index]!
                            try {
                                const member =
                                    guild.members.cache.get(userId) ??
                                    (await guild.members.fetch(userId))
                                if (!member) continue

                                const player = await getPlayer(guild.id)
                                if (player?.playing || player?.paused) {
                                    results[index] = guild.id
                                    const song = player.currentTrack
                                    if (song) {
                                        tracks[guild.id] = {
                                            title: song.title,
                                            author: song.author,
                                            thumbnail: song.artworkUrl
                                        }
                                    }
                                }
                                if (player?.paused) paused.add(guild.id)
                            } catch {
                                // A member lookup failure should not fail the entire status response.
                            }
                        }
                    }

                    await Promise.all(
                        Array.from({ length: Math.min(5, guilds.length) }, () => worker())
                    )

                    const guildIds = results.filter(
                        (guildId): guildId is string => guildId !== null
                    )
                    if (playingGuildCache.size >= 5_000) {
                        for (const [cachedUserId, entry] of playingGuildCache) {
                            if (entry.expiresAt <= Date.now()) {
                                playingGuildCache.delete(cachedUserId)
                            }
                        }
                    }
                    if (playingGuildCache.size >= 5_000) {
                        const oldestKey = playingGuildCache.keys().next().value
                        if (oldestKey) playingGuildCache.delete(oldestKey)
                    }
                    const playback = {
                        tracks,
                        playingGuildIds: guildIds,
                        pausedGuildIds: guildIds.filter((id) => paused.has(id))
                    }
                    playingGuildCache.set(userId, {
                        expiresAt: Date.now() + 12_000,
                        playback
                    })
                    return playback
                })()
                playingGuildRequests.set(userId, guildRequest)
            }

            try {
                return reply.send(await guildRequest)
            } finally {
                if (playingGuildRequests.get(userId) === guildRequest) {
                    playingGuildRequests.delete(userId)
                }
            }
        }
    )

    registerPlaybackRoutes(fastify, client, rateLimit)

    fastify.get<MusicParams>(
        '/api/guilds/:guildId/music/discover',
        { config: { rateLimit: { max: 30, timeWindow: 60_000 } }, preHandler: musicLimit() },
        async (request, reply) => {
            const { guildId } = request.params
            const access = await authorizeMusicRequest(client, request, reply, guildId, 'read')
            if (!access) return
            const player = access.player
            if (!player?.currentTrack) return reply.code(409).send({ message: '歌曲已變更' })
            const tracks = await recommendations(
                client,
                player,
                request.headers['x-discord-id'] as string
            )
            if (!client.musicManager!.isCurrent(player)) {
                return reply.code(409).send({ message: '歌曲已變更' })
            }
            return {
                tracks: tracks.map((t) => ({
                    title: t.title,
                    url: t.uri,
                    author: t.author,
                    duration: t.duration,
                    thumbnail: t.artworkUrl
                }))
            }
        }
    )
    fastify.get<MusicParams>(
        '/api/guilds/:guildId/music/favorites',
        { config: { rateLimit: { max: 30, timeWindow: 60_000 } }, preHandler: musicLimit() },
        async (request, reply) => {
            const member = await getGuildMember(client, request, reply, request.params.guildId)
            if (!member) return
            const lists = await Playlist.aggregate([
                { $match: { userId: member.id } },
                { $sort: { name: 1 } },
                {
                    $project: {
                        _id: 0,
                        id: { $toString: '$_id' },
                        name: 1,
                        isPrivate: 1,
                        revision: { $ifNull: [{ $toLong: '$updatedAt' }, 0] },
                        count: { $size: { $ifNull: ['$songs', []] } },
                        thumbnail: { $arrayElemAt: ['$songs.thumbnail', 0] }
                    }
                }
            ])
            return { lists }
        }
    )
    fastify.post<MusicParams & { Body: { url?: string; ids?: unknown; name?: string } }>(
        '/api/guilds/:guildId/music/favorites',
        { config: { rateLimit: { max: 30, timeWindow: 60_000 } }, preHandler: musicLimit() },
        async (request, reply) => {
            const access = await authorizeMusicRequest(
                client,
                request,
                reply,
                request.params.guildId,
                'read'
            )
            if (!access) return
            const track = access.player?.currentTrack
            const { url, ids, name } = request.body ?? {}
            if (!track?.uri || track.uri !== url) {
                return reply.code(409).send({ message: '歌曲已變更' })
            }
            const userId = request.headers['x-discord-id'] as string
            if (typeof name === 'string' && name.trim() && name.length <= 32) {
                return { message: await createList(userId, track, name) }
            }
            if (
                !Array.isArray(ids) ||
                !ids.length ||
                ids.length > 25 ||
                !ids.every((v) => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v))
            ) {
                return reply.code(400).send({ message: '播放清單無效' })
            }
            return { message: await saveSong(userId, track, ids) }
        }
    )

    fastify.post<
        MusicParams & {
            Body: { playbackId?: string; from?: unknown; to?: unknown; expectedTracks?: unknown }
        }
    >(
        '/api/guilds/:guildId/music/reorder',
        { config: { rateLimit: { max: 30, timeWindow: 60_000 } }, preHandler: musicLimit() },
        async (request, reply) => {
            const { guildId } = request.params
            return client.musicSessions.runExclusive(guildId, async () => {
                const access = await authorizeMusicRequest(
                    client,
                    request,
                    reply,
                    guildId,
                    'player'
                )
                if (!access) return
                const { player } = access
                if (
                    request.body?.playbackId !== undefined &&
                    player?.playbackId.description !== request.body.playbackId
                ) {
                    return reply.code(409).send({ code: 'STALE_PLAYBACK', message: '歌曲已切換。' })
                }
                if (!player?.currentTrack || (!player.playing && !player.paused)) {
                    return reply.code(409).send({ message: '目前沒有正在播放的音樂' })
                }

                const { from, to, expectedTracks } = request.body ?? {}
                const tracks = player.queue
                const visibleCount = Math.min(tracks.length, 10)

                if (
                    typeof from !== 'number' ||
                    !Number.isInteger(from) ||
                    typeof to !== 'number' ||
                    !Number.isInteger(to) ||
                    from < 0 ||
                    to < 0 ||
                    from >= visibleCount ||
                    to >= visibleCount ||
                    from === to ||
                    !Array.isArray(expectedTracks) ||
                    expectedTracks.length !== visibleCount ||
                    !expectedTracks.every(
                        (track): track is { url: string; title: string; duration: number } =>
                            typeof track === 'object' &&
                            track !== null &&
                            typeof track.url === 'string' &&
                            typeof track.title === 'string' &&
                            typeof track.duration === 'number'
                    )
                ) {
                    return reply.code(400).send({ message: '播放佇列排序資料無效' })
                }

                const currentSnapshot = tracks.slice(0, visibleCount)
                const isCurrentQueue = currentSnapshot.every((track, index) => {
                    const expected = expectedTracks[index]
                    if (!expected) return false
                    return (
                        (track.uri ?? '') === expected.url &&
                        (track.title ?? '') === expected.title &&
                        (track.duration ?? 0) === expected.duration
                    )
                })

                if (!isCurrentQueue) {
                    return reply.code(409).send({ message: '播放佇列已更新，請重新整理後再試' })
                }

                const reordered = await client.musicManager!.moveQueueTrack(
                    guildId,
                    from,
                    to,
                    currentSnapshot
                )
                if (!reordered) {
                    return reply.code(409).send({ message: '無法更新播放順序，請重新整理後再試' })
                }

                MusicController.requestRefresh(player, client)
                return reply.send({
                    ok: true,
                    queueLength: reordered.length,
                    tracks: reordered.slice(0, visibleCount).map((track) => ({
                        title: track.title,
                        url: track.uri,
                        duration: track.duration,
                        thumbnail: track.artworkUrl,
                        author: track.author
                    }))
                })
            })
        }
    )

    fastify.post<MusicParams & { Body: { position?: number; playbackId?: string } }>(
        '/api/guilds/:guildId/music/seek',
        { config: { rateLimit: { max: 30, timeWindow: 60_000 } }, preHandler: musicLimit() },
        async (request, reply) => {
            const started = Date.now()
            const { guildId } = request.params
            const access = await authorizeMusicRequest(client, request, reply, guildId, 'track')
            if (!access) return
            const { player } = access
            const position = request.body?.position
            const track = player?.currentTrack

            if (!player || (!player.playing && !player.paused) || !track) {
                return reply.code(409).send({ message: '目前沒有正在播放的音樂' })
            }
            if (
                track.isStream ||
                typeof track.duration !== 'number' ||
                !Number.isFinite(track.duration) ||
                track.duration <= 0
            ) {
                return reply.code(400).send({ message: '直播或無法定位的曲目不能調整進度' })
            }
            if (
                typeof position !== 'number' ||
                !Number.isFinite(position) ||
                !Number.isInteger(position) ||
                position < 0 ||
                position > track.duration
            ) {
                return reply.code(400).send({ message: 'position 必須是歌曲長度內的毫秒整數' })
            }

            const authorized = Date.now()
            try {
                assertPlayback(player, request.body?.playbackId)
                const applied = await seekLatest(
                    client,
                    player,
                    position,
                    async () =>
                        !!(await authorizeMusicRequest(client, request, reply, guildId, 'track'))
                )
                if (!applied) return
                MusicController.requestRefresh(player, client)
                const latest = await getPlayer(guildId)
                if (!latest || latest.playbackId !== player.playbackId) {
                    return reply.code(409).send({ code: 'STALE_PLAYBACK', message: '歌曲已切換。' })
                }
                return reply.send({
                    ok: true,
                    position: latest.position,
                    playbackId: latest.playbackId.description
                })
            } catch (error) {
                if (error instanceof MusicFailure) return failure(reply, error)
                if (error instanceof Error && error.name === 'TimeoutError') {
                    request.log.warn({ guildId, action: 'seek' }, 'NodeLink request timed out')
                    return failure(reply, timedOut())
                }
                fastify.log.error(error, '調整音樂進度失敗')
                return reply.code(500).send({ message: '調整音樂進度失敗' })
            } finally {
                const elapsedMs = Date.now() - started
                if (elapsedMs >= 3000) {
                    request.log.warn(
                        {
                            guildId,
                            action: 'seek',
                            elapsedMs,
                            requestId: musicTrace.getStore()?.id,
                            nodeMs: musicTrace.getStore()?.nodeMs,
                            queueMs: musicTrace.getStore()?.queueMs,
                            authorizationMs: authorized - started
                        },
                        'Slow music operation'
                    )
                }
            }
        }
    )

    fastify.post<MusicParams>(
        '/api/guilds/:guildId/music/skip',
        { config: { rateLimit: { max: 30, timeWindow: 60_000 } }, preHandler: musicLimit() },
        async (request, reply) => {
            const { guildId } = request.params
            const access = await authorizeMusicRequest(client, request, reply, guildId, 'track')
            if (!access) return
            const { player } = access

            if (!player || (!player.playing && !player.paused)) {
                return reply.code(400).send({ message: '目前沒有在播放音樂' })
            }
            if (!(await legacyAction(request, reply, player, 'skip'))) return
            return reply.send({ ok: true })
        }
    )

    fastify.post<MusicParams>(
        '/api/guilds/:guildId/music/pause',
        { config: { rateLimit: { max: 30, timeWindow: 60_000 } }, preHandler: musicLimit() },
        async (request, reply) => {
            const { guildId } = request.params
            const access = await authorizeMusicRequest(client, request, reply, guildId, 'track')
            if (!access) return
            const { player } = access

            if (!player || (!player.playing && !player.paused)) {
                return reply.code(400).send({ message: '目前沒有在播放音樂' })
            }
            if (player.paused) return reply.code(400).send({ message: '音樂已經是暫停狀態' })

            if (!(await legacyAction(request, reply, player, 'pause'))) return
            return reply.send({ ok: true })
        }
    )

    fastify.post<MusicParams>(
        '/api/guilds/:guildId/music/resume',
        { config: { rateLimit: { max: 30, timeWindow: 60_000 } }, preHandler: musicLimit() },
        async (request, reply) => {
            const { guildId } = request.params
            const access = await authorizeMusicRequest(client, request, reply, guildId, 'track')
            if (!access) return
            const { player } = access

            if (!player?.currentTrack) {
                return reply.code(400).send({ message: '目前沒有在播放音樂' })
            }
            if (!player.paused) return reply.code(400).send({ message: '音樂沒有在暫停狀態' })

            if (!(await legacyAction(request, reply, player, 'resume'))) return
            return reply.send({ ok: true })
        }
    )

    fastify.post<MusicParams & { Body: { query?: string } }>(
        '/api/guilds/:guildId/music/search',
        { config: { rateLimit: { max: 30, timeWindow: 60_000 } }, preHandler: musicLimit() },
        async (request, reply) => {
            const { guildId } = request.params
            if (!(await authorizeGuildMember(client, request, reply, guildId))) return
            const rawQuery = request.body?.query
            const query = typeof rawQuery === 'string' ? rawQuery.trim() : ''
            if (!query || query.length > 500) {
                return reply.code(400).send({ message: 'query 必須是 1 到 500 字元的字串' })
            }
            const music = client.musicManager
            if (!music) {
                return reply.code(503).send({ message: '音樂服務尚未初始化' })
            }
            try {
                const requester = request.headers['x-discord-id'] as string
                const result = await music.search({ query, requesterId: requester })
                if (result.loadType === 'error') throw result.error ?? new Error('Search failed')
                return reply.send({
                    playlist:
                        result.loadType === 'playlist' && result.tracks.length
                            ? { name: result.playlistName, count: result.tracks.length }
                            : undefined,
                    tracks: result.tracks.slice(0, 10).map((track) => ({
                        title: track.title,
                        url: track.uri,
                        duration: track.duration,
                        thumbnail: track.artworkUrl,
                        author: track.author,
                        source: track.sourceName
                    }))
                })
            } catch (error) {
                fastify.log.error(error, '搜尋歌曲失敗')
                return reply.code(502).send({ message: '搜尋歌曲失敗，請稍後再試' })
            }
        }
    )

    fastify.post<
        MusicParams & {
            Body: {
                url?: string
                playlist?: boolean
                playlistId?: string
                offset?: number
                revision?: string
                continuationChannel?: string
                continuing?: boolean
            }
        }
    >(
        '/api/guilds/:guildId/music/add',
        { config: { rateLimit: { max: 30, timeWindow: 60_000 } }, preHandler: musicLimit() },
        async (request, reply) => {
            const { guildId } = request.params
            const member = await getGuildMember(client, request, reply, guildId)
            if (!member) return
            const rawUrl = request.body?.url
            const url = typeof rawUrl === 'string' ? rawUrl.trim() : ''
            const { playlistId, offset = 0, revision, continuationChannel } = request.body ?? {}
            if (
                playlistId !== undefined &&
                (typeof playlistId !== 'string' ||
                    !/^[a-f0-9]{24}$/i.test(playlistId) ||
                    !Number.isSafeInteger(offset) ||
                    offset < 0 ||
                    url)
            ) {
                return reply.code(400).send({ message: '播放清單參數無效。' })
            }
            if (playlistId === undefined && (!url || url.length > 2000)) {
                return reply.code(400).send({ message: 'url 必須是 1 到 2000 字元的字串' })
            }
            const music = client.musicManager
            if (!music) {
                return reply.code(503).send({ message: '音樂服務尚未初始化' })
            }

            const voiceChannel = member.voice.channel
            if (!voiceChannel || !voiceChannel.isVoiceBased()) {
                return reply
                    .code(409)
                    .send({ message: '請先加入 Discord 語音頻道，再從 Dashboard 播放歌曲' })
            }

            const botMember = voiceChannel.guild.members.me
            if (
                !botMember ||
                voiceChannel.type !== ChannelType.GuildVoice ||
                !voiceChannel.joinable ||
                !voiceChannel.speakable
            ) {
                return reply.code(403).send({ message: 'Paper 沒有加入或在這個語音頻道發言的權限' })
            }

            const existing = await music.getPlayer(guildId)
            if (existing?.voiceChannelId && existing.voiceChannelId !== voiceChannel.id) {
                return reply.code(409).send({
                    message: 'Paper 目前正在其他語音頻道播放，請先在該頻道使用或停止播放器'
                })
            }

            try {
                if (playlistId && offset > 0 && continuationChannel !== voiceChannel.id) {
                    return reply.code(409).send({ message: '語音頻道已變更，已停止加入清單。' })
                }
                const continuing = !!playlistId && offset > 0 && request.body.continuing === true
                if (continuing && !existing) {
                    return reply.code(409).send({ message: '播放已結束，停止加入清單。' })
                }
                const owned = playlistId
                    ? await loadOwnedPlaylist(music, member.id, playlistId, offset, revision)
                    : null
                const result = owned
                    ? null
                    : await music.search({ query: url, requesterId: member.id })
                if (result?.loadType === 'error') throw result.error ?? new Error('Search failed')
                const batch = request.body.playlist === true
                if (!owned && batch && result?.loadType !== 'playlist') {
                    return reply.code(409).send({ message: '無法載入播放清單，請重新搜尋' })
                }
                const tracks =
                    owned?.tracks ?? (batch ? result!.tracks : result!.tracks.slice(0, 1))
                const progress = owned
                    ? { ...owned.progress, continuationChannel: voiceChannel.id }
                    : undefined
                const track = tracks[0]
                if (!track && owned) {
                    return reply.send({ ok: true, addedCount: 0, started: false, progress })
                }
                if (!track) return reply.code(404).send({ message: '找不到歌曲' })

                return await client.musicSessions.runExclusive(guildId, async () => {
                    const settings = existing
                        ? null
                        : await MusicRepository.fetchGuildSettings(guildId)
                    const checkVoice = () =>
                        authorizeMusicRequest(client, request, reply, guildId, 'enqueue', {
                            expectedChannel: voiceChannel.id
                        })
                    const checked = await checkVoice()
                    if (!checked) return
                    if (
                        owned &&
                        (checked.player?.playerId !== existing?.playerId ||
                            (continuing &&
                                (!checked.player ||
                                    client.musicSessions.peek(guildId)?.ended ||
                                    (!checked.player.currentTrack &&
                                        !checked.player.playing &&
                                        !checked.player.paused &&
                                        !checked.player.queue.length))))
                    ) {
                        return reply.code(409).send({ message: '播放器已變更，停止加入清單。' })
                    }
                    const player = await music.getOrCreatePlayer({
                        guildId,
                        voiceChannelId: voiceChannel.id,
                        textChannelId: voiceChannel.guild.systemChannelId ?? '',
                        volume: settings?.volume,
                        loop: settings?.repeatMode,
                        stayConnected: settings?.stayConnected,
                        autoPlay: settings?.autoplay
                    })
                    if (!(await checkVoice())) return
                    await music.enqueue(guildId, tracks)
                    const access = await checkVoice()
                    if (!access) return
                    const current = access.player
                    const started =
                        !!current &&
                        current.playerId === player.playerId &&
                        !current.currentTrack &&
                        !current.playing &&
                        !current.paused
                    if (owned && !continuing) {
                        void Playlist.updateOne(
                            { _id: playlistId, userId: member.id },
                            { $inc: { plays: 1 } },
                            { timestamps: false }
                        ).catch((error) => fastify.log.warn(error, '更新播放清單次數失敗'))
                    }
                    if (started) await music.play(guildId)
                    const latest = await music.getPlayer(guildId)
                    return reply.send({
                        ok: true,
                        started,
                        addedCount: tracks.length,
                        progress,
                        track: {
                            title: track.title,
                            url: track.uri,
                            duration: track.duration,
                            thumbnail: track.artworkUrl,
                            author: track.author
                        },
                        queueLength: latest?.queue.length ?? 0
                    })
                })
            } catch (error) {
                if (error instanceof MusicFailure) {
                    return reply
                        .code(error.status)
                        .send({ code: error.code, message: error.message })
                }
                fastify.log.error(error, '加入歌曲失敗')
                return reply.code(502).send({ message: '加入歌曲失敗，請稍後再試' })
            }
        }
    )

    fastify.get<MusicLyricsParams>(
        '/api/guilds/:guildId/music/lyrics',
        { config: { rateLimit: { max: 30, timeWindow: 60_000 } }, preHandler: musicLimit() },
        async (request, reply) => {
            const { guildId } = request.params
            if (!(await authorizeGuildMember(client, request, reply, guildId))) return
            const player = await getPlayer(guildId)
            const track = player?.currentTrack
            if (!track) return reply.code(404).send({ message: '目前沒有正在播放的歌曲' })

            // A delayed browser request must not populate the preceding song's cache.
            if (
                request.query.playbackId !== undefined &&
                request.query.playbackId !== player.playbackId.description
            ) {
                return failure(reply, stalePlayback())
            }
            const rawIndex = request.query.index
            const requestedIndex =
                rawIndex === undefined
                    ? 0
                    : typeof rawIndex === 'string' && /^\d+$/.test(rawIndex)
                      ? Number(rawIndex)
                      : Number.NaN
            if (!Number.isInteger(requestedIndex) || requestedIndex < 0 || requestedIndex >= 6) {
                return reply.code(400).send({ message: '歌詞搜尋結果索引無效' })
            }
            const requestedUrl = request.query.url
            if (
                requestedUrl !== undefined &&
                (typeof requestedUrl !== 'string' || requestedUrl.length > 2048)
            ) {
                return reply.code(400).send({ message: '歌詞候選 URL 無效' })
            }

            try {
                const songs = await lyricsService.load(
                    track,
                    async () => client.musicManager?.loadLyrics(guildId, track.encoded) ?? null
                )
                const candidates = songs.map((song, index) => ({
                    index,
                    title: song.title,
                    artist: song.artist?.name ?? track.author,
                    url: song.url
                }))
                // Prefer the provider URL as the stable candidate identity.
                // Search result positions can change, but a candidate URL identifies
                // the exact song selected by the user.
                const selectedIndex = requestedUrl
                    ? songs.findIndex((candidate) => candidate.url === requestedUrl)
                    : requestedIndex
                const song = selectedIndex >= 0 ? songs[selectedIndex] : undefined
                if (!song) {
                    return reply
                        .code(404)
                        .send({ code: 'LYRICS_NOT_FOUND', message: '找不到這首歌的歌詞' })
                }

                if (song.instrumental) {
                    return reply.send({ instrumental: true, source: song.source, lyrics: '' })
                }
                const lyrics = await song.lyrics()
                if (!lyrics?.trim()) {
                    return reply
                        .code(404)
                        .send({ code: 'LYRICS_NOT_FOUND', message: '找不到這首歌的歌詞' })
                }

                return reply.send({
                    title: song.title,
                    author: song.artist?.name || track.author,
                    url: song.url,
                    lines: song.lines?.filter((line) => line.text.trim()).slice(0, 1500),
                    lyrics: lyrics.slice(0, 20000),
                    truncated: lyrics.length > 20000,
                    source: song.source,
                    candidates,
                    selectedIndex
                })
            } catch (error) {
                fastify.log.error(error, '取得歌詞失敗')
                return reply.code(502).send({ message: '取得歌詞失敗，請稍後再試' })
            }
        }
    )

    fastify.post<MusicParams>(
        '/api/guilds/:guildId/music/previous',
        { config: { rateLimit: { max: 30, timeWindow: 60_000 } }, preHandler: musicLimit() },
        async (request, reply) => {
            const { guildId } = request.params
            const access = await authorizeMusicRequest(client, request, reply, guildId, 'player')
            if (!access) return
            const { player } = access
            if (!player?.currentTrack) {
                return reply.code(400).send({ message: '目前沒有正在播放的音樂' })
            }
            if (player.previousCount === 0) {
                return reply.code(409).send({ message: '沒有上一首歌曲' })
            }
            if (!(await legacyAction(request, reply, player, 'previous'))) return
            return reply.send({ ok: true })
        }
    )

    fastify.put<MusicParams & { Body: { volume?: number } }>(
        '/api/guilds/:guildId/music/volume',
        { config: { rateLimit: { max: 30, timeWindow: 60_000 } }, preHandler: musicLimit() },
        async (request, reply) => {
            const { guildId } = request.params
            return updateVolume(request, reply, guildId, request.body?.volume)
        }
    )

    fastify.put<MusicParams & { Body: { mode?: string } }>(
        '/api/guilds/:guildId/music/loop',
        { config: { rateLimit: { max: 30, timeWindow: 60_000 } }, preHandler: musicLimit() },
        async (request, reply) => {
            const { guildId } = request.params
            const access = await authorizeMusicRequest(client, request, reply, guildId, 'player')
            if (!access) return
            const { player } = access
            const mode = request.body?.mode
            if (!player) return reply.code(400).send({ message: '目前沒有音樂播放器' })
            if (mode !== 'off' && mode !== 'track' && mode !== 'queue') {
                return reply.code(400).send({ message: 'mode 必須是 off、track 或 queue' })
            }
            if (!(await legacyAction(request, reply, player, 'loop', mode))) return
            return reply.send({ ok: true, repeatMode: mode })
        }
    )

    fastify.post<MusicParams>(
        '/api/guilds/:guildId/music/shuffle',
        { config: { rateLimit: { max: 30, timeWindow: 60_000 } }, preHandler: musicLimit() },
        async (request, reply) => {
            const { guildId } = request.params
            const access = await authorizeMusicRequest(client, request, reply, guildId, 'player')
            if (!access) return
            const { player } = access
            if (!player?.currentTrack) {
                return reply.code(400).send({ message: '目前沒有正在播放的音樂' })
            }
            if (player.queue.length < 2) {
                return reply.code(409).send({ message: '佇列至少需要兩首歌曲才能隨機排序' })
            }
            if (!(await legacyAction(request, reply, player, 'shuffle'))) return
            return reply.send({ ok: true, queueLength: player.queue.length })
        }
    )

    fastify.put<MusicParams & { Body: { enabled?: boolean } }>(
        '/api/guilds/:guildId/music/autoplay',
        { config: { rateLimit: { max: 30, timeWindow: 60_000 } }, preHandler: musicLimit() },
        async (request, reply) => {
            const { guildId } = request.params
            const access = await authorizeMusicRequest(client, request, reply, guildId, 'player')
            if (!access) return
            const { player } = access
            const enabled = request.body?.enabled
            if (!player) return reply.code(400).send({ message: '目前沒有音樂播放器' })
            if (typeof enabled !== 'boolean') {
                return reply.code(400).send({ message: 'enabled 必須是布林值' })
            }
            if (!(await legacyAction(request, reply, player, 'autoplay', enabled))) return
            return reply.send({ ok: true, autoPlay: enabled })
        }
    )

    fastify.post<MusicParams & { Body: { action?: string; value?: unknown; playbackId?: string } }>(
        '/api/guilds/:guildId/music/control',
        { config: { rateLimit: { max: 30, timeWindow: 60_000 } }, preHandler: musicLimit() },
        async (request, reply) => {
            const started = Date.now()
            const { guildId } = request.params
            const { action, value } = request.body ?? {}
            if (action === 'volume') return updateVolume(request, reply, guildId, value, true)
            const scope =
                action === 'pause' || action === 'resume' || action === 'skip' ? 'track' : 'player'
            const access = await authorizeMusicRequest(client, request, reply, guildId, scope)
            if (!access) return
            const { player } = access

            if (!player) return reply.code(400).send({ message: '目前沒有音樂播放器' })

            const authorized = Date.now()
            try {
                assertPlayback(player, request.body?.playbackId)
                return await client.musicSessions.runExclusive(guildId, async () => {
                    const refreshed = await authorizeMusicRequest(
                        client,
                        request,
                        reply,
                        guildId,
                        scope
                    )
                    if (!refreshed) return
                    const live = refreshed.player
                    if (
                        !live ||
                        live.playbackId !== player.playbackId ||
                        !client.musicManager!.isCurrent(player)
                    ) {
                        return reply
                            .code(409)
                            .send({ code: 'STALE_PLAYBACK', message: '歌曲已切換。' })
                    }
                    if (Date.now() - started > 4000) throw timedOut()
                    switch (action) {
                        case 'pause':
                            if (!live.playing || live.paused) {
                                return reply.code(409).send({ message: '目前無法暫停音樂' })
                            }
                            await applyAction(client, live, 'pause')
                            break
                        case 'resume':
                            if (!live.currentTrack || !live.paused) {
                                return reply.code(409).send({ message: '目前無法恢復播放' })
                            }
                            await applyAction(client, live, 'resume')
                            break
                        case 'skip':
                            if (!live.playing && !live.paused) {
                                return reply.code(409).send({ message: '目前沒有正在播放的音樂' })
                            }
                            await applyAction(client, live, 'skip')
                            break
                        case 'previous':
                            if (!live.currentTrack || live.previousCount === 0) {
                                return reply.code(409).send({ message: '沒有上一首歌曲' })
                            }
                            await applyAction(client, live, 'previous')
                            break
                        case 'disconnect':
                        case 'stop':
                            await applyAction(client, live, action)
                            return reply.send({ ok: true, stopped: true })
                        case 'loop':
                            if (value !== 'off' && value !== 'track' && value !== 'queue') {
                                return reply
                                    .code(400)
                                    .send({ message: 'value 必須是 off、track 或 queue' })
                            }
                            await applyAction(client, live, 'loop', value)
                            break
                        case 'stayConnected':
                        case 'autoplay':
                            if (typeof value !== 'boolean') {
                                return reply.code(400).send({ message: 'value 必須是布林值' })
                            }
                            await applyAction(client, live, action, value)
                            break
                        case 'shuffle':
                            if (live.queue.length < 2) {
                                return reply
                                    .code(409)
                                    .send({ message: '佇列至少需要兩首歌曲才能隨機排序' })
                            }
                            await applyAction(client, live, 'shuffle')
                            break
                        default:
                            return reply.code(400).send({ message: '不支援的音樂控制操作' })
                    }

                    MusicController.requestRefresh(live, client)
                    const latest = (await getPlayer(guildId)) ?? live
                    return reply.send(controlStatus(latest))
                })
            } catch (error) {
                if (error instanceof MusicFailure) return failure(reply, error)
                if (error instanceof Error && error.name === 'TimeoutError') {
                    request.log.warn({ guildId, action }, 'NodeLink request timed out')
                    return failure(reply, timedOut())
                }
                fastify.log.error(error, '音樂控制操作失敗')
                return reply.code(500).send({ message: '音樂控制操作失敗' })
            } finally {
                const elapsedMs = Date.now() - started
                if (elapsedMs >= 3000) {
                    request.log.warn(
                        {
                            guildId,
                            action,
                            elapsedMs,
                            requestId: musicTrace.getStore()?.id,
                            nodeMs: musicTrace.getStore()?.nodeMs,
                            queueMs: musicTrace.getStore()?.queueMs,
                            authorizationMs: authorized - started
                        },
                        'Slow music operation'
                    )
                }
            }
        }
    )

    fastify.delete<MusicParams>(
        '/api/guilds/:guildId/music/queue',
        { config: { rateLimit: { max: 30, timeWindow: 60_000 } }, preHandler: musicLimit() },
        async (request, reply) => {
            const { guildId } = request.params
            const access = await authorizeMusicRequest(client, request, reply, guildId, 'player')
            if (!access) return
            const { player } = access

            if (!player) return reply.code(400).send({ message: '目前沒有在播放音樂' })
            if (!(await legacyAction(request, reply, player, 'disconnect'))) return
            return reply.send({ ok: true })
        }
    )
}
