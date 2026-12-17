export interface MusicSession {
    guildId: string
    playerId?: symbol
    playbackId?: symbol
    controllerMessageId?: string
    nextControllerRefresh?: number
    lyricsMessageId?: string
    progressUpdater?: NodeJS.Timeout
    queueEndTimeout?: NodeJS.Timeout
}

/**
 * Stores Paper-owned music state independently from the underlying player implementation.
 */
export class MusicSessionManager {
    private readonly sessions = new Map<string, MusicSession>()

    private readonly pending = new Map<string, Promise<void>>()

    peek(guildId: string): MusicSession | undefined {
        return this.sessions.get(guildId)
    }

    // Invalidate work synchronously, even while a Discord request is still pending.
    begin(guildId: string, playerId: symbol, playbackId?: symbol): MusicSession {
        const previous = this.peek(guildId)
        this.cleanup(guildId)
        const session = this.get(guildId)
        session.playerId = playerId
        session.playbackId = playbackId
        if (previous?.playerId === playerId) {
            session.controllerMessageId = previous.controllerMessageId
            session.lyricsMessageId = previous.lyricsMessageId
        }
        return session
    }

    // Event callbacks need a handled rejection. Request handlers need the result.
    serialize(guildId: string, work: () => Promise<void>): Promise<void> {
        return this.runExclusive(guildId, work).catch((error) => {
            console.error('Music lifecycle error', guildId, error)
        })
    }

    // A running job must never await its own tail.
    runExclusive<T>(guildId: string, work: () => Promise<T>): Promise<T> {
        const result = (this.pending.get(guildId) ?? Promise.resolve()).then(work)
        const tail = result.then(
            () => undefined,
            () => undefined
        )
        this.pending.set(guildId, tail)
        void tail.then(() => {
            if (this.pending.get(guildId) === tail) this.pending.delete(guildId)
        })
        return result
    }

    get(guildId: string): MusicSession {
        let session = this.sessions.get(guildId)

        if (!session) {
            session = { guildId }
            this.sessions.set(guildId, session)
        }

        return session
    }

    getControllerMessageId(guildId: string): string | undefined {
        return this.sessions.get(guildId)?.controllerMessageId
    }

    setControllerMessageId(guildId: string, messageId?: string): void {
        this.get(guildId).controllerMessageId = messageId
    }

    setProgressUpdater(guildId: string, timer: NodeJS.Timeout): void {
        const session = this.get(guildId)
        this.clearProgressUpdater(guildId)
        session.progressUpdater = timer
    }

    clearProgressUpdater(guildId: string): void {
        const session = this.sessions.get(guildId)
        if (!session?.progressUpdater) return

        clearInterval(session.progressUpdater)
        session.progressUpdater = undefined
    }

    setQueueEndTimeout(guildId: string, timer: NodeJS.Timeout): void {
        const session = this.get(guildId)
        this.clearQueueEndTimeout(guildId)
        session.queueEndTimeout = timer
    }

    clearQueueEndTimeout(guildId: string): void {
        const session = this.sessions.get(guildId)
        if (!session?.queueEndTimeout) return

        clearTimeout(session.queueEndTimeout)
        session.queueEndTimeout = undefined
    }

    cleanupAll(): void {
        for (const guildId of this.sessions.keys()) this.cleanup(guildId)
    }

    cleanup(guildId: string): void {
        this.clearProgressUpdater(guildId)
        this.clearQueueEndTimeout(guildId)
        this.sessions.delete(guildId)
    }
}

export default MusicSessionManager
