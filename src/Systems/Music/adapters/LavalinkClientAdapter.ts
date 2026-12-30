import { MusicFailure, musicTrace, requestId, stalePlayback, timedOut } from '../MusicOperation.js'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { Client } from 'discord.js'
import {
    LavalinkManager,
    NodeType,
    NodeLinkDefaultSources,
    type Player,
    type Track
} from 'lavalink-client'
import type { MusicAdapter, MusicAdapterEvents } from '../MusicAdapter.js'
import type {
    TrackLyrics,
    PlaybackCheckpoint,
    MusicDiagnostics,
    MusicLoopMode,
    MusicPlayerOptions,
    MusicPlayerSnapshot,
    MusicSearchQuery,
    MusicSearchResult,
    MusicTrack
} from '../types.js'

export interface LavalinkConnectionOptions {
    host: string
    port: number
    password: string
    secure: boolean
}

export class LavalinkClientAdapter implements MusicAdapter {
    private readonly events = new EventEmitter()
    private readonly manager: LavalinkManager
    private readonly originals = new WeakMap<MusicTrack, Track>()
    private readonly identities = new WeakMap<Player, { playerId: symbol; playbackId: symbol }>()
    // A delayed provider event may arrive after another entry with identical audio started.
    private readonly startedTracks = new WeakMap<Track, { playerId: symbol; playbackId: symbol }>()
    private initializing?: Promise<void>
    private readonly rawListener: (packet: Parameters<LavalinkManager['sendRawData']>[0]) => void

    constructor(
        private readonly client: Client,
        options: LavalinkConnectionOptions
    ) {
        this.manager = new LavalinkManager({
            nodes: [
                {
                    id: 'Main Node',
                    nodeType: NodeType.NodeLink,
                    host: options.host,
                    port: options.port,
                    authorization: options.password,
                    secure: options.secure,
                    // NodeLink can wait 15s for a playback event during stream handoff.
                    requestSignalTimeoutMS: 25_000,
                    retryAmount: 10,
                    retryDelay: 5000
                }
            ],
            sendToShard: (guildId, payload) => {
                client.guilds.cache.get(guildId)?.shard.send(payload)
            },
            autoSkip: true,
            autoMove: true,
            catchLifeCycleRejections: true,
            playerOptions: {
                defaultSearchPlatform: 'ytsearch',
                allowCustomSources: true,
                onDisconnect: { destroyPlayer: true },
                onEmptyQueue: { autoPlayFunction: (player, track) => this.autoplay(player, track) },
                enforceSponsorBlockRequestForEventEnablement: false
            }
        })
        Object.assign(this.manager.utils.SourcesRecord, NodeLinkDefaultSources)
        this.rawListener = (packet: Parameters<LavalinkManager['sendRawData']>[0]) => {
            void this.manager
                .sendRawData(packet)
                .catch((error) => this.emit('debug', { message: String(error) }))
        }
        this.bindEvents()
    }

    async initialize(): Promise<void> {
        if (this.manager.initiated) return
        if (!this.initializing) {
            this.initializing = this.initializeManager().finally(() => {
                this.initializing = undefined
            })
        }
        return this.initializing
    }

    private async initializeManager(): Promise<void> {
        if (!this.client.user) throw new Error('Discord client is not ready')
        this.client.on('raw', this.rawListener)
        try {
            await this.manager.init({
                id: this.client.user.id,
                username: this.client.user.username
            })
            if (!this.manager.initiated) throw new Error('Failed to initialize music provider')
        } catch (error) {
            this.client.off('raw', this.rawListener)
            throw error
        }
    }

    async destroy(): Promise<void> {
        this.client.off('raw', this.rawListener)
        try {
            await this.manager.nodeManager.disconnectAll(true, true)
        } finally {
            this.events.removeAllListeners()
        }
    }

    private requirePlayer(guildId: string): Player {
        const player = this.manager.getPlayer(guildId)
        if (!player) throw new Error(`No music player exists for guild ${guildId}`)
        return player
    }

    private normalize(track: Track | null | undefined): MusicTrack | null {
        if (!track?.encoded) return null
        const requester = track.requester
        const requesterId =
            typeof requester === 'object' &&
            requester &&
            'id' in requester &&
            typeof requester.id === 'string'
                ? requester.id
                : undefined
        const info = track.info
        const mirroredTrack =
            track.pluginInfo && 'mirroredTrack' in track.pluginInfo
                ? track.pluginInfo.mirroredTrack
                : undefined
        const playbackSource =
            mirroredTrack &&
            typeof mirroredTrack === 'object' &&
            'sourceName' in mirroredTrack &&
            typeof mirroredTrack.sourceName === 'string'
                ? mirroredTrack.sourceName
                : undefined
        const result: MusicTrack = {
            identifier: info.identifier,
            encoded: track.encoded,
            title: info.title,
            author: info.author,
            duration: info.duration ?? 0,
            uri: info.uri ?? '',
            artworkUrl:
                info.artworkUrl ??
                (info.sourceName === 'youtube'
                    ? `https://img.youtube.com/vi/${info.identifier}/mqdefault.jpg`
                    : undefined),
            sourceName: info.sourceName,
            playbackSource,
            isStream: info.isStream,
            requesterId
        }
        this.originals.set(result, track)
        return result
    }

    private identity(player: Player) {
        let identity = this.identities.get(player)
        if (!identity) {
            // A UUID description lets Redis-backed source menus identify this exact playback.
            identity = { playerId: Symbol(), playbackId: Symbol(randomUUID()) }
            this.identities.set(player, identity)
        }
        return identity
    }

    isCurrent(snapshot: MusicPlayerSnapshot): boolean {
        const player = this.manager.getPlayer(snapshot.guildId)
        if (!player || this.identity(player).playbackId !== snapshot.playbackId) return false
        if (snapshot.currentTrack) {
            return player.queue.current === this.originals.get(snapshot.currentTrack)
        }
        return (
            !player.queue.current &&
            !player.playing &&
            !player.paused &&
            !player.queue.tracks.length
        )
    }

    private snapshot(player: Player): MusicPlayerSnapshot {
        return {
            ...this.identity(player),
            guildId: player.guildId,
            voiceChannelId: player.voiceChannelId ?? '',
            textChannelId: player.textChannelId ?? '',
            connected: !!player.connected,
            playing: player.playing,
            paused: player.paused,
            volume: player.volume,
            position: player.position,
            currentTrack: this.normalize(player.queue.current),
            previousCount: player.queue.previous.length,
            history: player.queue.previous
                .slice(0, 25)
                .map((t) => this.normalize(t))
                .filter((t): t is MusicTrack => !!t),
            queue: player.queue.tracks
                .filter((track) => this.manager.utils.isTrack(track))
                .map((track) => this.normalize(track))
                .filter((track): track is MusicTrack => !!track),
            loop: player.repeatMode,
            stayConnected: player.getData<boolean>('paper:stayConnected') ?? false,
            autoPlay: player.getData<boolean>('paper:autoPlay') ?? false
        }
    }

    async search(query: MusicSearchQuery): Promise<MusicSearchResult> {
        const node = this.manager.nodeManager
            .leastUsedNodes('players')
            .find((candidate) => candidate.sessionId)
        if (!node) {
            return { loadType: 'error', tracks: [], error: new Error('No connected music node') }
        }
        try {
            const result = await node.search(
                { query: query.query },
                { id: query.requesterId },
                false
            )
            return {
                loadType: result.loadType,
                playlistName: result.playlist?.name,
                tracks: result.tracks
                    .map((track) => this.normalize(track))
                    .filter((track): track is MusicTrack => !!track),
                error: result.exception ? new Error(result.exception.message) : undefined
            }
        } catch (error) {
            return {
                loadType: 'error',
                tracks: [],
                error: error instanceof Error ? error : new Error(String(error))
            }
        }
    }

    async loadLyrics(guildId: string, encoded: string): Promise<TrackLyrics | null> {
        const node = this.manager.getPlayer(guildId)?.node
        if (!node || !encoded) return null

        const query = new URLSearchParams({ encodedTrack: encoded, type: 'lyrics' })
        const { response } = await node.rawRequest(`/loadlyrics?${query}`, (options) => {
            options.signal = AbortSignal.timeout(10000)
        })
        if (response.status === 204) return null
        if (!response.ok) throw new Error(`NodeLink lyrics HTTP ${response.status}`)
        const result = await response.json()
        if (result?.loadType === 'empty') return null
        if (result?.loadType !== 'lyrics' || !Array.isArray(result.data?.lines)) {
            throw new Error('Invalid NodeLink lyrics response')
        }
        const lines = (result.data.lines as unknown[]).flatMap((line) => {
            if (
                !line ||
                typeof line !== 'object' ||
                !('text' in line) ||
                typeof line.text !== 'string'
            ) {
                return []
            }
            const time = 'time' in line && typeof line.time === 'number' ? line.time : NaN
            return [{ text: line.text, time }]
        })
        const text = lines
            .map((line) => line.text)
            .join('\n')
            .trim()
        if (!text) return null
        const timed = lines.filter((line) => Number.isFinite(line.time) && line.time >= 0)
        return {
            text,
            lines:
                result.data.synced && timed.length
                    ? timed.sort((a, b) => a.time - b.time)
                    : undefined
        }
    }

    async getPlayer(guildId: string): Promise<MusicPlayerSnapshot | null> {
        const player = this.manager.getPlayer(guildId)
        return player ? this.snapshot(player) : null
    }

    private readonly restoring = new WeakMap<Track, PlaybackCheckpoint>()
    async recover(saved: PlaybackCheckpoint, local: MusicPlayerSnapshot | null) {
        const { guildId, currentTrack } = saved
        const node = this.manager.nodeManager.nodes.get('Main Node')
        if (!node?.connected || !node.sessionId) throw new Error('Node not ready')
        const session = node.sessionId
        // The list endpoint silently omits failed worker reads. Only an explicit
        // player-not-found response permits reconstruction, never a missing session.
        const { response } = await node.rawRequest(
            '/sessions/' + session + '/players/' + guildId,
            (options) => {
                options.signal = AbortSignal.timeout(3000)
            }
        )
        const remote = await response.json()
        const missing =
            response.status === 404 && /^player not (found|assigned)\b/i.test(remote?.message ?? '')
        if ((!response.ok && !missing) || node.sessionId !== session || !node.connected) {
            throw new Error('Cannot verify remote player')
        }
        let player = this.manager.getPlayer(guildId)
        if (local ? !this.isCurrent(local) : !!player) return 'skipped' as const
        if (!missing) {
            if (
                remote?.guildId !== guildId ||
                !remote.track ||
                !Number.isFinite(remote.state?.position) ||
                remote.state.position < 0 ||
                typeof remote.paused !== 'boolean'
            ) {
                return 'skipped' as const
            }
            if (!player || remote.track.encoded !== currentTrack.encoded) return 'skipped' as const
            player.lastPosition = remote.state.position
            player.lastPositionChange = remote.paused ? null : Date.now()
            player.paused = remote.paused
            player.playing = true
            return 'resumed' as const
        }
        const track = this.buildTrack(currentTrack)
        const queue = saved.queue.map((item) => this.buildTrack(item))
        if (!player) {
            await this.createPlayer(saved)
            player = this.requirePlayer(guildId)
        }
        try {
            if (!local) {
                if (queue.length) await player.queue.add(queue)
                await player.connect()
            }
            if (
                this.manager.getPlayer(guildId) !== player ||
                (local && !this.isCurrent(local)) ||
                (!local && player.queue.current)
            ) {
                return 'skipped' as const
            }
            // Player.play({ clientTrack }) forces noReplace=false in lavalink-client 2.11.
            // Preserve the original queue head until the guarded provider update starts.
            const previous = player.queue.current
            this.restoring.set(track, saved)
            player.queue.current = track
            try {
                const ack = await node.updatePlayer({
                    guildId,
                    noReplace: true,
                    playerOptions: {
                        track: {
                            encoded: track.encoded,
                            userData: currentTrack.requesterId
                                ? { requester: { id: currentTrack.requesterId } }
                                : {}
                        },
                        volume: player.lavalinkVolume,
                        position: currentTrack.isStream ? 0 : saved.position,
                        paused: saved.paused,
                        voice: local && player.voice?.token ? player.voice : undefined
                    }
                })
                if (ack?.track?.encoded && ack.track.encoded !== track.encoded) {
                    if (player.queue.current === track) player.queue.current = previous
                    return 'skipped' as const
                }
                if (!ack?.track?.encoded) throw new Error('Recovery not acknowledged')
                if (player.queue.current === track) {
                    player.playing = true
                    player.paused = saved.paused
                    player.lastPosition = saved.position
                    player.lastPositionChange = saved.paused ? null : Date.now()
                    await player.queue.utils.save()
                }
            } catch (error) {
                if (player.queue.current === track && this.restoring.has(track)) {
                    player.queue.current = previous
                }
                throw error
            }
            return 'rebuilt' as const
        } catch (error) {
            if (
                !local &&
                this.manager.getPlayer(guildId) === player &&
                (!player.queue.current || player.queue.current === track)
            ) {
                await player.destroy('Playback recovery failed')
            }
            throw error
        }
    }

    async createPlayer(options: MusicPlayerOptions): Promise<void> {
        const player = this.manager.createPlayer({
            guildId: options.guildId,
            voiceChannelId: options.voiceChannelId,
            textChannelId: options.textChannelId,
            selfDeaf: options.selfDeaf ?? true,
            volume: options.volume ?? 50
        })
        if (options.loop) await player.setRepeatMode(options.loop)
        player.setData('paper:stayConnected', options.stayConnected ?? false)
        player.setData('paper:autoPlay', options.autoPlay ?? false)
    }

    async destroyPlayer(guildId: string, reason?: string): Promise<void> {
        await this.manager.getPlayer(guildId)?.destroy(reason)
    }

    async connect(guildId: string, selfDeaf = true): Promise<void> {
        const player = this.requirePlayer(guildId)
        player.options.selfDeaf = selfDeaf
        await player.connect()
    }

    async disconnect(guildId: string): Promise<void> {
        await this.requirePlayer(guildId).disconnect()
    }
    async play(guildId: string): Promise<void> {
        await this.requirePlayer(guildId).play()
    }
    // A lost PATCH response does not tell us whether the worker executed it.
    // Read back once without replaying the command or touching a replacement.
    private async reconcile(player: Player, playback: symbol) {
        const { node, guildId } = player
        const track = player.queue.current
        if (!node?.sessionId || !track || this.identity(player).playbackId !== playback) return
        try {
            const { response } = await node.rawRequest(
                '/sessions/' + node.sessionId + '/players/' + guildId,
                (options) => {
                    options.signal = AbortSignal.timeout(1500)
                }
            )
            if (!response.ok) {
                await response.body?.cancel()
                return
            }
            const state = await response.json()
            if (
                this.manager.getPlayer(guildId) !== player ||
                this.identity(player).playbackId !== playback ||
                player.queue.current !== track ||
                state?.track?.encoded !== track.encoded ||
                typeof state.paused !== 'boolean' ||
                !Number.isFinite(state.state?.position) ||
                state.state.position < 0
            ) {
                return
            }
            player.paused = state.paused
            player.lastPosition = state.state.position
            player.lastPositionChange = state.paused ? null : Date.now()
        } catch {
            // Preserve the original failure. Subsequent gateway updates still apply.
        }
    }

    private async changePause(guildId: string, pause: boolean) {
        const player = this.requirePlayer(guildId)
        const playback = this.identity(player).playbackId
        const before = {
            paused: player.paused,
            lastPosition: player.lastPosition,
            lastPositionChange: player.lastPositionChange
        }
        try {
            if (pause) await player.pause()
            else await player.resume()
        } catch (error) {
            if (
                this.manager.getPlayer(guildId) === player &&
                this.identity(player).playbackId === playback
            ) {
                Object.assign(player, before)
                await this.reconcile(player, playback)
            }
            throw error
        }
    }
    async pause(guildId: string): Promise<void> {
        await this.changePause(guildId, true)
    }
    async resume(guildId: string): Promise<void> {
        await this.changePause(guildId, false)
    }
    async stop(guildId: string): Promise<void> {
        await this.requirePlayer(guildId).stopPlaying(true, false)
    }
    async skip(guildId: string, position?: number): Promise<void> {
        const player = this.requirePlayer(guildId)
        if (position !== undefined) {
            if (
                !Number.isInteger(position) ||
                position < 0 ||
                position >= player.queue.tracks.length
            ) {
                throw new Error('Invalid queue position')
            }
            const track = player.queue.tracks[position]
            if (!track || !this.manager.utils.isTrack(track)) throw new Error('Invalid track')
            await player.queue.splice(position, 1)
            await player.play({ clientTrack: track })
            return
        }
        await player.skip(0, false)
    }
    async previous(guildId: string, index = 0): Promise<void> {
        const player = this.requirePlayer(guildId)
        const track = player.queue.previous[index]
        if (!track || !Number.isInteger(index)) throw new Error('No previous track')
        await player.play({ clientTrack: track })
        const position = player.queue.previous.indexOf(track)
        if (position === 0) {
            await player.queue.shiftPrevious()
        } else if (position > 0) {
            player.queue.previous.splice(position, 1)
            await player.queue.utils.save()
        }
    }
    async seek(guildId: string, positionMs: number): Promise<void> {
        const player = this.requirePlayer(guildId)
        const track = player.queue.current
        const node = player.node
        if (!track || !node.sessionId) throw stalePlayback()
        if (
            track.info.isStream ||
            track.info.isSeekable === false ||
            !Number.isSafeInteger(positionMs) ||
            positionMs < 0 ||
            positionMs > track.info.duration
        ) {
            throw new MusicFailure('SEEK_UNSUPPORTED', 400, '這首歌曲不支援指定的播放位置。')
        }
        // Player.seek mutates lastPosition before PATCH and accepts HTTP errors.
        const playback = this.identity(player).playbackId
        try {
            const { response } = await node.rawRequest(
                '/sessions/' + node.sessionId + '/players/' + guildId,
                (options) => {
                    options.method = 'PATCH'
                    options.headers = { ...options.headers, 'Content-Type': 'application/json' }
                    options.body = JSON.stringify({ position: positionMs })
                }
            )
            if (!response.ok) {
                await response.body?.cancel()
                if (response.status === 504) throw timedOut()
                throw new MusicFailure(
                    'SEEK_REJECTED',
                    response.status === 409 ? 409 : 502,
                    '播放服務無法跳轉，請重新確認進度。'
                )
            }
            const result = await response.json()
            if (
                this.manager.getPlayer(guildId) !== player ||
                player.queue.current !== track ||
                this.identity(player).playbackId !== playback ||
                result?.track?.encoded !== track.encoded
            ) {
                throw stalePlayback()
            }
            const confirmed = result?.state?.position
            if (!Number.isFinite(confirmed) || confirmed < 0) {
                throw new MusicFailure('SEEK_UNCONFIRMED', 502, '無法確認播放位置。')
            }
            player.lastPosition = confirmed
            player.lastPositionChange = player.paused ? null : Date.now()
        } catch (error) {
            if (!(error instanceof MusicFailure) || error.status >= 500) {
                await this.reconcile(player, playback)
            }
            throw error
        }
    }
    async clearQueue(guildId: string): Promise<void> {
        const queue = this.requirePlayer(guildId).queue
        if (queue.tracks.length) await queue.splice(0, queue.tracks.length)
    }
    async enqueue(guildId: string, tracks: MusicTrack[], next = false): Promise<void> {
        const player = this.requirePlayer(guildId)
        const originals = tracks.map((track) => this.originals.get(track) ?? this.buildTrack(track))
        await player.queue.add(originals, next ? 0 : undefined)
        this.emit('queueAdd', { player: this.snapshot(player), tracks })
    }

    private buildTrack(track: MusicTrack): Track {
        return this.manager.utils.buildTrack(
            {
                encoded: track.encoded,
                info: {
                    identifier: track.identifier,
                    title: track.title,
                    author: track.author,
                    duration: track.duration,
                    artworkUrl: track.artworkUrl ?? null,
                    uri: track.uri,
                    sourceName: track.sourceName as Track['info']['sourceName'],
                    isSeekable: !track.isStream,
                    isStream: track.isStream,
                    isrc: null
                },
                pluginInfo: {}
            },
            track.requesterId ? { id: track.requesterId } : undefined
        )
    }

    async replaceTrack(
        guildId: string,
        expected: MusicTrack,
        replacement: MusicTrack
    ): Promise<boolean> {
        const player = this.manager.getPlayer(guildId)
        const current = player?.queue.current
        if (
            !player ||
            !current ||
            current.encoded !== expected.encoded ||
            this.normalize(current)?.requesterId !== expected.requesterId
        ) {
            return false
        }

        const track = this.buildTrack({ ...replacement, requesterId: expected.requesterId })
        try {
            await player.play({
                clientTrack: track,
                position: replacement.isStream
                    ? 0
                    : Math.min(
                          Math.max(0, player.position),
                          Math.max(0, replacement.duration - 1000)
                      ),
                paused: player.paused
            })
        } catch (error) {
            // lavalink-client sets queue.current before sending the REST update.
            if (player.queue.current === track) {
                player.queue.current = current
                await player.queue.utils.save()
            }
            throw error
        }
        return true
    }

    async moveQueueTrack(
        guildId: string,
        from: number,
        to: number | null,
        expected: MusicTrack[]
    ): Promise<MusicTrack[] | null> {
        const player = this.manager.getPlayer(guildId)
        if (!player?.queue.current) return null

        const visible = player.queue.tracks.slice(0, Math.max(10, expected.length))
        if (
            visible.length !== expected.length ||
            !visible.every((track, index) => track.encoded === expected[index]?.encoded) ||
            !Number.isInteger(from) ||
            (to !== null && !Number.isInteger(to)) ||
            from < 0 ||
            (to !== null && to < 0) ||
            from >= visible.length ||
            (to !== null && to >= visible.length) ||
            from === to
        ) {
            return null
        }

        const [moved] = visible.splice(from, 1)
        if (!moved) return null
        if (to === null) {
            await player.queue.splice(from, 1)
            return this.snapshot(player).queue
        }
        visible.splice(to, 0, moved)
        await player.queue.splice(0, visible.length, visible)
        return this.snapshot(player).queue
    }

    async shuffle(guildId: string): Promise<void> {
        await this.requirePlayer(guildId).queue.shuffle()
    }
    async setVolume(guildId: string, volume: number): Promise<void> {
        await this.requirePlayer(guildId).setVolume(volume)
    }
    async setLoop(guildId: string, mode: MusicLoopMode): Promise<void> {
        await this.requirePlayer(guildId).setRepeatMode(mode)
    }
    async setStayConnected(guildId: string, enabled: boolean): Promise<void> {
        this.requirePlayer(guildId).setData('paper:stayConnected', enabled)
    }
    async setAutoPlay(guildId: string, enabled: boolean): Promise<void> {
        this.requirePlayer(guildId).setData('paper:autoPlay', enabled)
    }

    private async autoplay(player: Player, last: Track): Promise<void> {
        if (!last || !player.getData<boolean>('paper:autoPlay')) return
        const { playbackId } = this.identity(player)
        const info = last.info
        const query =
            info.sourceName === 'youtube'
                ? `https://www.youtube.com/watch?v=${info.identifier}&list=RD${info.identifier}`
                : `${info.author} ${info.title}`
        try {
            let result
            if (info.sourceName === 'spotify' || info.sourceName === 'deezer') {
                try {
                    result = await player.node.search(
                        {
                            query:
                                info.sourceName === 'spotify'
                                    ? `seed_tracks=${info.identifier}`
                                    : info.identifier,
                            source: info.sourceName === 'spotify' ? 'sprec' : 'dzrec'
                        },
                        last.requester,
                        false
                    )
                } catch {
                    // Fall back to a normal search when the recommendation source is unavailable.
                }
            }
            if (!result?.tracks.length) {
                result = await player.node.search({ query }, last.requester, false)
            }
            if (
                this.manager.getPlayer(player.guildId) !== player ||
                this.identity(player).playbackId !== playbackId ||
                player.queue.current ||
                player.queue.tracks.length ||
                !player.getData<boolean>('paper:autoPlay')
            ) {
                return
            }
            const excluded = new Set([
                info.identifier,
                ...player.queue.previous.map((track) => track.info.identifier)
            ])
            const next = result.tracks.find(
                (track) => track.encoded && !excluded.has(track.info.identifier)
            )
            if (next) await player.queue.add(next)
        } catch (error) {
            this.emit('debug', { message: `Autoplay search failed: ${String(error)}` })
        }
    }

    getDiagnostics(guildId?: string): MusicDiagnostics {
        const nodes = [...this.manager.nodeManager.nodes.values()]
        const players = [...this.manager.players.values()]
        return {
            totalNodes: nodes.length,
            onlineCount: nodes.filter((node) => node.connected).length,
            readyCount: nodes.filter((node) => node.connected && node.sessionId).length,
            playerCount: players.length,
            playingCount: players.filter((player) => player.playing).length,
            activeCount: players.filter((player) => player.playing || player.paused).length,
            guildNode: guildId ? this.manager.getPlayer(guildId)?.node.id : undefined,
            nodes: nodes.map((node) => ({
                identifier: node.id,
                status:
                    node.connected && node.sessionId
                        ? 'ready'
                        : node.connected
                          ? 'connected'
                          : 'offline',
                latency: node.heartBeatPing ?? -1,
                localPlayers: players.filter((player) => player.node.id === node.id).length,
                remotePlayers: node.stats?.players
            }))
        }
    }
    async reloadNodes(): Promise<number> {
        return this.manager.nodeManager.reconnectAll()
    }

    on<K extends keyof MusicAdapterEvents>(
        event: K,
        listener: (payload: MusicAdapterEvents[K]) => void
    ): void {
        if (!this.events.listeners(event).includes(listener)) this.events.on(event, listener)
    }
    off<K extends keyof MusicAdapterEvents>(
        event: K,
        listener: (payload: MusicAdapterEvents[K]) => void
    ): void {
        this.events.off(event, listener)
    }
    private emit<K extends keyof MusicAdapterEvents>(
        event: K,
        payload: MusicAdapterEvents[K]
    ): void {
        this.events.emit(event, payload)
    }

    private isEarlierTrack(player: Player, track: Track | null | undefined): boolean {
        const started = track && this.startedTracks.get(track)
        const current = this.identity(player)
        return started?.playerId === current.playerId && started.playbackId !== current.playbackId
    }

    private bindEvents(): void {
        const manager = this.manager
        manager.on('playerCreate', (player) => {
            if (manager.getPlayer(player.guildId) !== player) return
            this.emit('playerCreate', {
                guildId: player.guildId,
                playerId: this.identity(player).playerId
            })
        })
        manager.on('trackStart', (player, track, payload) => {
            if (
                !track ||
                player.queue.current !== track ||
                manager.getPlayer(player.guildId) !== player
            ) {
                return
            }
            if (payload?.track?.encoded && payload.track.encoded !== track.encoded) return
            const restored = this.restoring.get(track)
            if (restored) {
                this.restoring.delete(track)
                player.paused = restored.paused
                player.lastPosition = restored.position
                player.lastPositionChange = restored.paused ? null : Date.now()
            }
            // Loops can reuse the exact same provider track object.
            const identity = this.identity(player)
            identity.playbackId = Symbol(randomUUID())
            this.startedTracks.set(track, { ...identity })
            // NodeLink can report a mirror only when playback actually starts.
            const info = payload?.track?.pluginInfo
            if (track && info && 'mirroredTrack' in info) {
                Object.assign(track.pluginInfo, { mirroredTrack: info.mirroredTrack })
            }
            const normalized = this.normalize(track)
            if (normalized) {
                this.emit('trackStart', {
                    restored: !!restored,
                    guildId: player.guildId,
                    player: this.snapshot(player),
                    track: normalized
                })
            }
        })
        manager.on('trackEnd', (player, track, payload) => {
            if (this.isEarlierTrack(player, track)) return
            const normalized = this.normalize(track)
            if (
                normalized &&
                (!player.queue.current || player.queue.current.encoded === normalized.encoded)
            ) {
                this.emit('trackEnd', {
                    guildId: player.guildId,
                    player: this.snapshot(player),
                    track: normalized,
                    reason: payload.reason
                })
            }
        })
        manager.on('queueEnd', (player, track) => {
            const ended = track && manager.utils.isTrack(track) ? track : null
            if (this.isEarlierTrack(player, ended)) return
            const snapshot = this.snapshot(player)
            const normalized = this.normalize(ended)
            this.emit('queueEnd', {
                guildId: player.guildId,
                player: snapshot,
                track: normalized ?? undefined
            })
        })
        manager.on('trackError', (player, track, payload) => {
            this.emit('trackError', {
                guildId: player.guildId,
                player: this.snapshot(player),
                track:
                    this.normalize(track && manager.utils.isTrack(track) ? track : null) ??
                    undefined,
                error:
                    payload instanceof Error
                        ? payload
                        : new Error(payload.exception?.message ?? payload.error ?? 'Track error'),
                providerHandlesRecovery: true
            })
        })
        manager.on('playerPaused', (player) =>
            this.emit('playerPause', { guildId: player.guildId })
        )
        manager.on('playerResumed', (player) =>
            this.emit('playerResume', { guildId: player.guildId })
        )
        manager.on('playerDisconnect', (player) => {
            this.emit('autoLeave', { guildId: player.guildId, ...this.identity(player) })
        })
        manager.on('playerDestroy', (player, reason) =>
            this.emit('playerDestroy', {
                playerId: this.identity(player).playerId,
                guildId: player.guildId,
                reason: reason ? String(reason) : undefined
            })
        )
        manager.on('debug', (_, data) => this.emit('debug', { message: data.message }))
        const nodes = manager.nodeManager
        const instrumented = new WeakSet<object>()
        nodes.on('connect', (node) => {
            if (!instrumented.has(node)) {
                instrumented.add(node)
                const raw = node.rawRequest.bind(node)
                node.rawRequest = async (endpoint, modify) => {
                    const trace = musicTrace.getStore()
                    const start = Date.now()
                    try {
                        const result = await raw(endpoint, (options) => {
                            modify?.(options)
                            options.headers = {
                                ...options.headers,
                                'x-request-id': trace?.id ?? requestId(undefined)
                            }
                            if (trace && !trace.finished && options.method === 'PATCH') {
                                const remaining = 29000 - (Date.now() - trace.started)
                                if (remaining <= 0) throw timedOut()
                                options.signal = AbortSignal.timeout(Math.min(25000, remaining))
                            }
                        })
                        if (result.options.method === 'PATCH' && !result.response.ok) {
                            await result.response.body?.cancel()
                            if (result.response.status === 504) throw timedOut()
                            if (result.response.status === 409) {
                                throw new MusicFailure(
                                    'SEEK_REJECTED',
                                    409,
                                    '播放服務無法跳轉，請重新確認進度。'
                                )
                            }
                            throw new MusicFailure('PLAYER_REJECTED', 502, '播放服務無法完成操作。')
                        }
                        return result
                    } finally {
                        if (trace) trace.nodeMs += Date.now() - start
                    }
                }
            }
            this.emit('nodeConnect', { identifier: node.id })
        })
        nodes.on('raw', (node, payload) => {
            if (
                payload &&
                typeof payload === 'object' &&
                'op' in payload &&
                payload.op === 'ready'
            ) {
                // The client's reconnect() reads options.sessionId. The raw event
                // precedes its own ready handler, so defer REST work by one turn.
                if ('sessionId' in payload && typeof payload.sessionId === 'string') {
                    const sessionId = payload.sessionId
                    node.options.sessionId = sessionId
                    setImmediate(() => {
                        if (!node.connected || node.sessionId !== sessionId) return
                        void node
                            .updateSession(true, 15)
                            .catch((error) =>
                                this.emit('nodeError', { identifier: node.id, error })
                            )
                        this.emit('nodeReady', { identifier: node.id, stats: node.stats })
                    })
                }
            }
        })
        nodes.on('disconnect', (node, reason) =>
            this.emit('nodeDisconnect', { identifier: node.id, reason: reason.reason })
        )
        nodes.on('error', (node, error) => this.emit('nodeError', { identifier: node.id, error }))
        nodes.on('reconnecting', (node) =>
            this.emit('nodeReconnect', {
                identifier: node.id,
                attempt: node.reconnectionAttemptCount,
                delay: node.options.retryDelay ?? 5000
            })
        )
        nodes.on('destroy', (node) => this.emit('nodeDestroy', { identifier: node.id }))
    }
}
