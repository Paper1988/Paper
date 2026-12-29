import type { MusicAdapter, MusicAdapterEvents } from '@/Systems/Music/MusicAdapter.js'
import type { MusicSession, MusicSessionManager } from '@/Systems/Music/MusicSessionManager.js'
import type {
    PlaybackCheckpoint,
    MusicDiagnostics,
    MusicLoopMode,
    MusicPlayerOptions,
    MusicPlayerSnapshot,
    MusicSearchQuery,
    MusicSearchResult,
    MusicTrack
} from '@/Systems/Music/types.js'

/**
 * Stable Paper-owned entry point for music operations.
 *
 * Commands, components, and services should depend on this facade rather than
 * a concrete Lavalink provider. Provider selection stays inside the adapter.
 */
export class MusicManager {
    private readonly creating = new Map<string, Promise<MusicPlayerSnapshot>>()
    constructor(
        private readonly adapter: MusicAdapter,
        readonly sessions: MusicSessionManager
    ) {}

    getDiagnostics(guildId?: string): MusicDiagnostics {
        return this.adapter.getDiagnostics(guildId)
    }

    shutdownRecovery?: () => Promise<void>
    recover(checkpoint: PlaybackCheckpoint, local: MusicPlayerSnapshot | null) {
        return this.adapter.recover?.(checkpoint, local) ?? Promise.resolve('skipped' as const)
    }

    reloadNodes(): Promise<number> {
        return this.adapter.reloadNodes()
    }

    initialize(): Promise<void> {
        return this.adapter.initialize()
    }

    async destroy(): Promise<void> {
        try {
            await this.shutdownRecovery?.()
            await this.adapter.destroy()
        } finally {
            this.sessions.cleanupAll()
            await this.sessions.drain()
        }
    }

    search(query: MusicSearchQuery): Promise<MusicSearchResult> {
        return this.adapter.search(query)
    }

    isCurrent(player: MusicPlayerSnapshot): boolean {
        return this.adapter.isCurrent(player)
    }

    loadLyrics(guildId: string, encoded: string) {
        return this.adapter.loadLyrics(guildId, encoded)
    }

    getPlayer(guildId: string): Promise<MusicPlayerSnapshot | null> {
        return this.adapter.getPlayer(guildId)
    }

    createPlayer(options: MusicPlayerOptions): Promise<void> {
        return this.adapter.createPlayer(options)
    }

    async getOrCreatePlayer(options: MusicPlayerOptions): Promise<MusicPlayerSnapshot> {
        let pending = this.creating.get(options.guildId)
        if (!pending) {
            pending = this.ensurePlayer(options)
            this.creating.set(options.guildId, pending)
        }
        try {
            const player = await pending
            if (player.voiceChannelId !== options.voiceChannelId) {
                throw new Error('Player is in another voice channel')
            }
            return player
        } finally {
            if (this.creating.get(options.guildId) === pending) {
                this.creating.delete(options.guildId)
            }
        }
    }

    private async ensurePlayer(options: MusicPlayerOptions): Promise<MusicPlayerSnapshot> {
        let player = await this.getPlayer(options.guildId)
        if (!player) {
            await this.createPlayer(options)
            player = await this.getPlayer(options.guildId)
        }
        if (!player) throw new Error('Failed to create player')
        if (player.voiceChannelId !== options.voiceChannelId) {
            throw new Error('Player is in another voice channel')
        }
        if (!player.connected) {
            await this.connect(options.guildId, options.selfDeaf ?? true)
            player = await this.getPlayer(options.guildId)
        }
        if (!player) throw new Error('Player disappeared')
        return player
    }

    async destroyPlayer(guildId: string, reason?: string): Promise<void> {
        const session = this.sessions.peek(guildId)
        await this.publish(guildId, this.adapter.destroyPlayer(guildId, reason))
        if (session && this.sessions.peek(guildId) === session) this.sessions.cleanup(guildId)
    }

    connect(guildId: string, selfDeaf?: boolean): Promise<void> {
        return this.adapter.connect(guildId, selfDeaf)
    }

    private async publish<T>(guildId: string, operation: Promise<T>): Promise<T> {
        try {
            return await operation
        } finally {
            // Failed commands may also reconcile the provider's local state.
            this.sessions.changed(guildId)
        }
    }

    play(guildId: string): Promise<void> {
        return this.publish(guildId, this.adapter.play(guildId))
    }

    async pause(guildId: string): Promise<void> {
        const session = this.sessions.peek(guildId)
        await this.publish(guildId, this.adapter.pause(guildId))
        if (session && this.sessions.peek(guildId) === session) {
            this.sessions.scheduleLyrics(session, true)
        }
    }

    async resume(guildId: string): Promise<void> {
        const session = this.sessions.peek(guildId)
        await this.publish(guildId, this.adapter.resume(guildId))
        if (session && this.sessions.peek(guildId) === session) {
            this.sessions.scheduleLyrics(session, false)
        }
    }

    async stop(guildId: string): Promise<void> {
        const session = this.sessions.peek(guildId)
        await this.publish(guildId, this.adapter.stop(guildId))
        if (session === this.sessions.peek(guildId)) this.sessions.retireCheckpoint?.(guildId)
        if (session) this.finishIfUnchanged(session)
    }

    skip(guildId: string, position?: number): Promise<void> {
        return this.publish(guildId, this.adapter.skip(guildId, position))
    }

    clearQueue(guildId: string): Promise<void> {
        return this.publish(guildId, this.adapter.clearQueue(guildId))
    }

    private finishIfUnchanged(session: MusicSession): void {
        const { guildId } = session
        void this.sessions.serialize(guildId, async () => {
            if (this.sessions.peek(guildId) === session) {
                await this.sessions.finishController(session)
            }
        })
    }

    async disconnect(guildId: string): Promise<void> {
        const session = this.sessions.peek(guildId)
        await this.publish(guildId, this.adapter.disconnect(guildId))
        if (session === this.sessions.peek(guildId)) this.sessions.retireCheckpoint?.(guildId)
        if (session) this.finishIfUnchanged(session)
    }

    previous(guildId: string, index?: number): Promise<void> {
        return this.publish(guildId, this.adapter.previous(guildId, index))
    }

    seek(guildId: string, positionMs: number): Promise<void> {
        return this.publish(guildId, this.adapter.seek(guildId, positionMs))
    }

    enqueue(guildId: string, tracks: MusicTrack[], next = false): Promise<void> {
        return this.publish(guildId, this.adapter.enqueue(guildId, tracks, next))
    }

    replaceTrack(guildId: string, expected: MusicTrack, replacement: MusicTrack): Promise<boolean> {
        return this.publish(guildId, this.adapter.replaceTrack(guildId, expected, replacement))
    }

    moveQueueTrack(
        guildId: string,
        from: number,
        to: number | null,
        expected: MusicTrack[]
    ): Promise<MusicTrack[] | null> {
        return this.publish(guildId, this.adapter.moveQueueTrack(guildId, from, to, expected))
    }

    shuffle(guildId: string): Promise<void> {
        return this.publish(guildId, this.adapter.shuffle(guildId))
    }

    setVolume(guildId: string, volume: number): Promise<void> {
        return this.publish(guildId, this.adapter.setVolume(guildId, volume))
    }

    setLoop(guildId: string, mode: MusicLoopMode): Promise<void> {
        return this.publish(guildId, this.adapter.setLoop(guildId, mode))
    }

    setStayConnected(guildId: string, enabled: boolean): Promise<void> {
        return this.publish(guildId, this.adapter.setStayConnected(guildId, enabled))
    }
    setAutoPlay(guildId: string, enabled: boolean): Promise<void> {
        return this.publish(guildId, this.adapter.setAutoPlay(guildId, enabled))
    }

    on<K extends keyof MusicAdapterEvents>(
        event: K,
        listener: (payload: MusicAdapterEvents[K]) => void
    ): void {
        this.adapter.on(event, listener)
    }

    off<K extends keyof MusicAdapterEvents>(
        event: K,
        listener: (payload: MusicAdapterEvents[K]) => void
    ): void {
        this.adapter.off(event, listener)
    }
}

export default MusicManager
