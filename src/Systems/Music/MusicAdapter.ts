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
} from './types.js'

/**
 * Provider-neutral boundary for Paper's music subsystem.
 *
 * Implementations may use lavalink-client or another Lavalink
 * client, but provider-specific classes must not cross this interface.
 */
export interface MusicAdapter {
    getDiagnostics(guildId?: string): MusicDiagnostics
    recover?(
        checkpoint: PlaybackCheckpoint,
        local: MusicPlayerSnapshot | null
    ): Promise<'resumed' | 'rebuilt' | 'skipped'>
    reloadNodes(): Promise<number>
    initialize(): Promise<void>
    destroy(): Promise<void>

    search(query: MusicSearchQuery): Promise<MusicSearchResult>

    isCurrent(player: MusicPlayerSnapshot): boolean
    loadLyrics(guildId: string, encoded: string): Promise<TrackLyrics | null>
    getPlayer(guildId: string): Promise<MusicPlayerSnapshot | null>
    createPlayer(options: MusicPlayerOptions): Promise<void>
    destroyPlayer(guildId: string, reason?: string): Promise<void>

    connect(guildId: string, selfDeaf?: boolean): Promise<void>
    play(guildId: string): Promise<void>
    pause(guildId: string): Promise<void>
    resume(guildId: string): Promise<void>
    /** Stop playback and clear the queue in the same provider operation. */
    stop(guildId: string): Promise<void>
    skip(guildId: string, position?: number): Promise<void>
    clearQueue(guildId: string): Promise<void>
    disconnect(guildId: string): Promise<void>
    previous(guildId: string, index?: number): Promise<void>
    seek(guildId: string, positionMs: number): Promise<void>

    enqueue(guildId: string, tracks: MusicTrack[], next?: boolean): Promise<void>
    replaceTrack(guildId: string, expected: MusicTrack, replacement: MusicTrack): Promise<boolean>
    moveQueueTrack(
        guildId: string,
        from: number,
        to: number | null,
        expected: MusicTrack[]
    ): Promise<MusicTrack[] | null>
    shuffle(guildId: string): Promise<void>
    setVolume(guildId: string, volume: number): Promise<void>
    setLoop(guildId: string, mode: MusicLoopMode): Promise<void>
    setStayConnected(guildId: string, enabled: boolean): Promise<void>
    setAutoPlay(guildId: string, enabled: boolean): Promise<void>

    on<K extends keyof MusicAdapterEvents>(
        event: K,
        listener: (payload: MusicAdapterEvents[K]) => void
    ): void
    off<K extends keyof MusicAdapterEvents>(
        event: K,
        listener: (payload: MusicAdapterEvents[K]) => void
    ): void
}

export interface MusicAdapterEvents {
    trackStart: {
        restored?: boolean
        player: MusicPlayerSnapshot
        guildId: string
        track: MusicTrack
    }
    trackEnd: { player: MusicPlayerSnapshot; guildId: string; track: MusicTrack; reason?: string }
    trackError: {
        player: MusicPlayerSnapshot
        guildId: string
        track?: MusicTrack
        error: Error
        providerHandlesRecovery?: boolean
    }
    queueEnd: { player: MusicPlayerSnapshot; guildId: string; track?: MusicTrack }
    playerCreate: { guildId: string; playerId: symbol }
    playerDestroy: { guildId: string; playerId: symbol; reason?: string }
    queueAdd: { player: MusicPlayerSnapshot; tracks: MusicTrack[] }
    playerPlay: { guildId: string }
    playerPause: { guildId: string }
    playerResume: { guildId: string }
    debug: { message: string }
    autoLeave: { guildId: string; playerId: symbol; playbackId: symbol }
    nodeReady: { identifier: string; stats: unknown }
    nodeReconnect: { identifier: string; attempt: number; delay: number }
    nodeDestroy: { identifier: string }
    nodeConnect: { identifier: string }
    nodeDisconnect: { identifier: string; reason?: string }
    nodeError: { identifier: string; error: Error }
}
