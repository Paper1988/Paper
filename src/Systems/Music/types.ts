export type TimedLine = { time: number; text: string }
export type TrackLyrics = { text: string; lines?: TimedLine[] }

export type MusicLoopMode = 'off' | 'track' | 'queue'

/**
 * Normalized track data consumed by Paper's commands and UI.
 * No Lavalink-client or provider-specific track object should escape an adapter.
 */
export interface MusicTrack {
    identifier: string
    encoded: string
    title: string
    author: string
    duration: number
    uri: string
    artworkUrl?: string
    sourceName: string
    playbackSource?: string
    isStream: boolean
    requesterId?: string
}

export interface MusicSearchQuery {
    query: string
    requesterId: string
}

export interface MusicSearchResult {
    loadType: 'track' | 'search' | 'playlist' | 'empty' | 'error'
    tracks: MusicTrack[]
    playlistName?: string
    error?: Error
}

export interface MusicPlayerOptions {
    guildId: string
    voiceChannelId: string
    textChannelId: string
    selfDeaf?: boolean
    volume?: number
    stayConnected?: boolean
    autoPlay?: boolean
    loop?: MusicLoopMode
}

export interface MusicPlayerSnapshot {
    readonly playerId: symbol
    readonly playbackId: symbol
    guildId: string
    voiceChannelId: string
    textChannelId: string
    connected: boolean
    playing: boolean
    paused: boolean
    volume: number
    position: number
    currentTrack: MusicTrack | null
    previousCount: number
    history?: MusicTrack[]
    queue: MusicTrack[]
    loop: MusicLoopMode
    autoPlay: boolean
    stayConnected?: boolean
}

export interface MusicDiagnostics {
    totalNodes: number
    onlineCount: number
    readyCount: number
    playerCount: number
    playingCount: number
    activeCount: number
    guildNode?: string
    nodes: Array<{
        identifier: string
        status: 'ready' | 'connected' | 'offline'
        latency: number
        localPlayers: number
        remotePlayers?: number
    }>
}

export interface PlaybackCheckpoint extends MusicPlayerOptions {
    savedAt: number
    currentTrack: MusicTrack
    queue: MusicTrack[]
    paused: boolean
    position: number
    controllerMessageId?: string
    volume: number
    loop: MusicLoopMode
    autoPlay: boolean
}
