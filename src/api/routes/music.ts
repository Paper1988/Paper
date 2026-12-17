import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { changeVolume } from '@/Systems/Music/MusicVolume.js'
import type { MusicPlayerSnapshot } from '@/Systems/Music/types.js'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { ChannelType } from 'discord.js'
import Genius from 'genius-lyrics-axios'
import { cleanGeniusLyrics } from '@/libs/utils/cleanGeniusLyrics.js'
import { MusicRepository } from '@/Systems/Music/MusicRepository.js'
import { authorizeMusicRequest, authorizeGuildMember, getGuildMember } from '../authorization.js'
import type { RateLimit } from '../rateLimit.js'

export function registerMusicRoutes(
    fastify: FastifyInstance,
    client: PaperClient,
    rateLimit: RateLimit
) {
    const lyricsSearchCache = new Map<
        string,
        { expiresAt: number; songs: Awaited<ReturnType<Genius.Client['songs']['search']>> }
    >()
    const playingGuildCache = new Map<string, { expiresAt: number; guildIds: string[] }>()
    const playingGuildRequests = new Map<string, Promise<string[]>>()

    type MusicParams = { Params: { guildId: string } }
    type MusicLyricsParams = {
        Params: { guildId: string }
        Querystring: { index?: string; url?: string }
    }
    const getPlayer = (guildId: string) =>
        client.musicManager?.getPlayer(guildId) ?? Promise.resolve(null)
    const musicLimit = () => rateLimit(30, 60_000)

    const controlStatus = (latest: MusicPlayerSnapshot) => ({
        ok: true,
        playing: latest.playing || latest.paused,
        paused: latest.paused,
        position: latest.position ?? 0,
        volume: latest.volume,
        repeatMode: latest.loop,
        autoPlay: latest.autoPlay
    })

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
        const result = await changeVolume(client, member, value)
        if (!result.ok) return reply.code(result.status).send({ message: result.message })
        if (includeStatus) {
            const latest = await getPlayer(guildId)
            return reply.send(controlStatus(latest ?? { ...result.player, volume: value }))
        }
        return reply.send({ ok: true, volume: value })
    }

    // Batch playback status so the dashboard does not poll every guild queue.
    fastify.get(
        '/api/music/servers',
        { preHandler: rateLimit(30, 60_000) },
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
                return reply.send({ playingGuildIds: cached.guildIds })
            }
            if (cached) playingGuildCache.delete(userId)

            let guildRequest = playingGuildRequests.get(userId)
            if (!guildRequest) {
                guildRequest = (async () => {
                    const guilds = [...client.guilds.cache.values()]
                    const results: Array<string | null> = new Array(guilds.length).fill(null)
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
                                if (player?.playing || player?.paused) results[index] = guild.id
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
                    playingGuildCache.set(userId, {
                        expiresAt: Date.now() + 12_000,
                        guildIds
                    })
                    return guildIds
                })()
                playingGuildRequests.set(userId, guildRequest)
            }

            try {
                return reply.send({ playingGuildIds: await guildRequest })
            } finally {
                if (playingGuildRequests.get(userId) === guildRequest) {
                    playingGuildRequests.delete(userId)
                }
            }
        }
    )

    fastify.get<MusicParams>(
        '/api/guilds/:guildId/music/queue',
        { preHandler: musicLimit() },
        async (request, reply) => {
            const { guildId } = request.params
            const access = await authorizeMusicRequest(client, request, reply, guildId, 'read')
            if (!access) return
            const { player, permissions } = access
            const controls = {
                canControl: permissions.player,
                canControlTrack: permissions.track,
                canEnqueue: permissions.enqueue,
                canAdjustVolume: permissions.enqueue && !!player
            }
            if (!player?.currentTrack) {
                return reply.send({ playing: false, tracks: [], ...controls })
            }

            return reply.send({
                playing: true,
                ...controls,
                paused: player.paused,
                position: player.position ?? 0,
                repeatMode: player.loop,
                volume: player.volume,
                autoPlay: player.autoPlay,
                queueLength: player.queue.length,
                previousAvailable: player.previousCount > 0,
                currentTrack: {
                    title: player.currentTrack?.title,
                    url: player.currentTrack?.uri,
                    duration: player.currentTrack?.duration,
                    position: player.position,
                    thumbnail: player.currentTrack?.artworkUrl,
                    author: player.currentTrack?.author,
                    requestedBy: player.currentTrack?.requesterId,
                    isStream: player.currentTrack?.isStream,
                    playbackSource: player.currentTrack?.playbackSource
                },
                tracks: player.queue.slice(0, 10).map((track) => ({
                    title: track.title,
                    url: track.uri,
                    duration: track.duration,
                    thumbnail: track.artworkUrl,
                    author: track.author,
                    requestedBy: track.requesterId
                }))
            })
        }
    )

    fastify.post<
        MusicParams & { Body: { from?: unknown; to?: unknown; expectedTracks?: unknown } }
    >(
        '/api/guilds/:guildId/music/reorder',
        { preHandler: musicLimit() },
        async (request, reply) => {
            const { guildId } = request.params
            const access = await authorizeMusicRequest(client, request, reply, guildId, 'player')
            if (!access) return
            const { player } = access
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
        }
    )

    fastify.post<MusicParams & { Body: { position?: number } }>(
        '/api/guilds/:guildId/music/seek',
        { preHandler: musicLimit() },
        async (request, reply) => {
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

            try {
                await client.musicManager!.seek(guildId, position)
                return reply.send({ ok: true, position })
            } catch (error) {
                fastify.log.error(error, '調整音樂進度失敗')
                return reply.code(500).send({ message: '調整音樂進度失敗' })
            }
        }
    )

    fastify.post<MusicParams>(
        '/api/guilds/:guildId/music/skip',
        { preHandler: musicLimit() },
        async (request, reply) => {
            const { guildId } = request.params
            const access = await authorizeMusicRequest(client, request, reply, guildId, 'track')
            if (!access) return
            const { player } = access

            if (!player || (!player.playing && !player.paused)) {
                return reply.code(400).send({ message: '目前沒有在播放音樂' })
            }
            await client.musicManager!.skip(guildId)
            return reply.send({ ok: true })
        }
    )

    fastify.post<MusicParams>(
        '/api/guilds/:guildId/music/pause',
        { preHandler: musicLimit() },
        async (request, reply) => {
            const { guildId } = request.params
            const access = await authorizeMusicRequest(client, request, reply, guildId, 'track')
            if (!access) return
            const { player } = access

            if (!player || (!player.playing && !player.paused)) {
                return reply.code(400).send({ message: '目前沒有在播放音樂' })
            }
            if (player.paused) return reply.code(400).send({ message: '音樂已經是暫停狀態' })

            await client.musicManager!.pause(guildId)
            return reply.send({ ok: true })
        }
    )

    fastify.post<MusicParams>(
        '/api/guilds/:guildId/music/resume',
        { preHandler: musicLimit() },
        async (request, reply) => {
            const { guildId } = request.params
            const access = await authorizeMusicRequest(client, request, reply, guildId, 'track')
            if (!access) return
            const { player } = access

            if (!player?.currentTrack) {
                return reply.code(400).send({ message: '目前沒有在播放音樂' })
            }
            if (!player.paused) return reply.code(400).send({ message: '音樂沒有在暫停狀態' })

            await client.musicManager!.resume(guildId)
            return reply.send({ ok: true })
        }
    )

    fastify.post<MusicParams & { Body: { query?: string } }>(
        '/api/guilds/:guildId/music/search',
        { preHandler: musicLimit() },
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

    fastify.post<MusicParams & { Body: { url?: string } }>(
        '/api/guilds/:guildId/music/add',
        { preHandler: musicLimit() },
        async (request, reply) => {
            const { guildId } = request.params
            const member = await getGuildMember(client, request, reply, guildId)
            if (!member) return
            const rawUrl = request.body?.url
            const url = typeof rawUrl === 'string' ? rawUrl.trim() : ''
            if (!url || url.length > 2000) {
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
                const result = await music.search({ query: url, requesterId: member.id })
                if (result.loadType === 'error') throw result.error ?? new Error('Search failed')
                const track = result.tracks[0]
                if (!track) return reply.code(404).send({ message: '找不到歌曲' })

                const settings = existing ? null : await MusicRepository.fetchGuildSettings(guildId)
                const checkVoice = () =>
                    authorizeMusicRequest(client, request, reply, guildId, 'enqueue', {
                        expectedChannel: voiceChannel.id
                    })
                if (!(await checkVoice())) return
                const player = await music.getOrCreatePlayer({
                    guildId,
                    voiceChannelId: voiceChannel.id,
                    textChannelId: voiceChannel.guild.systemChannelId ?? '',
                    volume: settings?.volume,
                    loop: settings?.repeatMode,
                    autoPlay: settings?.autoplay
                })
                if (!(await checkVoice())) return
                await music.enqueue(guildId, [track])
                const access = await checkVoice()
                if (!access) return
                const current = access.player
                const started =
                    !!current &&
                    current.playerId === player.playerId &&
                    !current.currentTrack &&
                    !current.playing &&
                    !current.paused
                if (started) await music.play(guildId)
                const latest = await music.getPlayer(guildId)
                return reply.send({
                    ok: true,
                    started,
                    track: {
                        title: track.title,
                        url: track.uri,
                        duration: track.duration,
                        thumbnail: track.artworkUrl,
                        author: track.author
                    },
                    queueLength: latest?.queue.length ?? 0
                })
            } catch (error) {
                fastify.log.error(error, '加入歌曲失敗')
                return reply.code(502).send({ message: '加入歌曲失敗，請稍後再試' })
            }
        }
    )

    fastify.get<MusicLyricsParams>(
        '/api/guilds/:guildId/music/lyrics',
        { preHandler: musicLimit() },
        async (request, reply) => {
            const { guildId } = request.params
            if (!(await authorizeGuildMember(client, request, reply, guildId))) return
            const player = await getPlayer(guildId)
            const track = player?.currentTrack
            if (!track) return reply.code(404).send({ message: '目前沒有正在播放的歌曲' })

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
                // Keep one stable Genius result set per currently playing track.
                // Re-running search for every selection can reorder results and make
                // the same index point to a different song.
                const cacheKey = `${guildId}:${track.uri}`
                const now = Date.now()
                let cached = lyricsSearchCache.get(cacheKey)
                if (!cached || cached.expiresAt <= now) {
                    const genius = new Genius.Client()
                    const searchQuery = [track.title, track.author].filter(Boolean).join(' ')
                    const songs = (await genius.songs.search(searchQuery)).slice(0, 6)
                    cached = { expiresAt: now + 10 * 60 * 1000, songs }
                    lyricsSearchCache.set(cacheKey, cached)

                    // Bound memory usage for long-running bot processes.
                    if (lyricsSearchCache.size > 100) {
                        const oldestKey = lyricsSearchCache.keys().next().value
                        if (oldestKey) lyricsSearchCache.delete(oldestKey)
                    }
                }

                const songs = cached.songs
                const candidates = songs.map((song, index) => ({
                    index,
                    title: song.title,
                    artist: song.artist?.name ?? track.author,
                    url: song.url
                }))
                // Prefer the Genius URL as the stable candidate identity.
                // Search result positions can change, but a candidate URL identifies
                // the exact song selected by the user.
                const selectedIndex = requestedUrl
                    ? songs.findIndex((candidate) => candidate.url === requestedUrl)
                    : requestedIndex
                const song = selectedIndex >= 0 ? songs[selectedIndex] : undefined
                if (!song) return reply.code(404).send({ message: '找不到這首歌的歌詞' })

                const lyrics = cleanGeniusLyrics(await song.lyrics())
                if (!lyrics?.trim()) return reply.code(404).send({ message: '找不到這首歌的歌詞' })

                return reply.send({
                    title: song.title,
                    author: song.artist?.name || track.author,
                    url: song.url,
                    lyrics: lyrics.slice(0, 20000),
                    truncated: lyrics.length > 20000,
                    source: 'Genius',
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
        { preHandler: musicLimit() },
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
            await client.musicManager!.previous(guildId)
            return reply.send({ ok: true })
        }
    )

    fastify.put<MusicParams & { Body: { volume?: number } }>(
        '/api/guilds/:guildId/music/volume',
        { preHandler: musicLimit() },
        async (request, reply) => {
            const { guildId } = request.params
            return updateVolume(request, reply, guildId, request.body?.volume)
        }
    )

    fastify.put<MusicParams & { Body: { mode?: string } }>(
        '/api/guilds/:guildId/music/loop',
        { preHandler: musicLimit() },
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
            await client.musicManager!.setLoop(guildId, mode)
            return reply.send({ ok: true, repeatMode: mode })
        }
    )

    fastify.post<MusicParams>(
        '/api/guilds/:guildId/music/shuffle',
        { preHandler: musicLimit() },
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
            await client.musicManager!.shuffle(guildId)
            return reply.send({ ok: true, queueLength: player.queue.length })
        }
    )

    fastify.put<MusicParams & { Body: { enabled?: boolean } }>(
        '/api/guilds/:guildId/music/autoplay',
        { preHandler: musicLimit() },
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
            await client.musicManager!.setAutoPlay(guildId, enabled)
            return reply.send({ ok: true, autoPlay: enabled })
        }
    )

    fastify.post<MusicParams & { Body: { action?: string; value?: unknown } }>(
        '/api/guilds/:guildId/music/control',
        { preHandler: musicLimit() },
        async (request, reply) => {
            const { guildId } = request.params
            const { action, value } = request.body ?? {}
            if (action === 'volume') return updateVolume(request, reply, guildId, value, true)
            const scope =
                action === 'pause' || action === 'resume' || action === 'skip' ? 'track' : 'player'
            const access = await authorizeMusicRequest(client, request, reply, guildId, scope)
            if (!access) return
            const { player } = access

            if (!player) return reply.code(400).send({ message: '目前沒有音樂播放器' })

            try {
                switch (action) {
                    case 'pause':
                        if (!player.playing || player.paused) {
                            return reply.code(409).send({ message: '目前無法暫停音樂' })
                        }
                        await client.musicManager!.pause(guildId)
                        break
                    case 'resume':
                        if (!player.currentTrack || !player.paused) {
                            return reply.code(409).send({ message: '目前無法恢復播放' })
                        }
                        await client.musicManager!.resume(guildId)
                        break
                    case 'skip':
                        if (!player.playing && !player.paused) {
                            return reply.code(409).send({ message: '目前沒有正在播放的音樂' })
                        }
                        await client.musicManager!.skip(guildId)
                        break
                    case 'previous':
                        if (!player.currentTrack || player.previousCount === 0) {
                            return reply.code(409).send({ message: '沒有上一首歌曲' })
                        }
                        await client.musicManager!.previous(guildId)
                        break
                    case 'stop':
                        await client.musicManager!.destroyPlayer(guildId)
                        return reply.send({ ok: true, stopped: true })
                    case 'loop':
                        if (value !== 'off' && value !== 'track' && value !== 'queue') {
                            return reply
                                .code(400)
                                .send({ message: 'value 必須是 off、track 或 queue' })
                        }
                        await client.musicManager!.setLoop(guildId, value)
                        break
                    case 'autoplay':
                        if (typeof value !== 'boolean') {
                            return reply.code(400).send({ message: 'value 必須是布林值' })
                        }
                        await client.musicManager!.setAutoPlay(guildId, value)
                        break
                    case 'shuffle':
                        if (player.queue.length < 2) {
                            return reply
                                .code(409)
                                .send({ message: '佇列至少需要兩首歌曲才能隨機排序' })
                        }
                        await client.musicManager!.shuffle(guildId)
                        break
                    default:
                        return reply.code(400).send({ message: '不支援的音樂控制操作' })
                }

                const latest = (await getPlayer(guildId)) ?? player
                return reply.send(controlStatus(latest))
            } catch (error) {
                fastify.log.error(error, '音樂控制操作失敗')
                return reply.code(500).send({ message: '音樂控制操作失敗' })
            }
        }
    )

    fastify.delete<MusicParams>(
        '/api/guilds/:guildId/music/queue',
        { preHandler: musicLimit() },
        async (request, reply) => {
            const { guildId } = request.params
            const access = await authorizeMusicRequest(client, request, reply, guildId, 'player')
            if (!access) return
            const { player } = access

            if (!player) return reply.code(400).send({ message: '目前沒有在播放音樂' })
            await client.musicManager!.destroyPlayer(guildId)
            return reply.send({ ok: true })
        }
    )
}
