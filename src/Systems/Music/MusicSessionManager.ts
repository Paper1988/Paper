import { musicTrace } from './MusicOperation.js'
export interface MusicSession {
    guildId: string
    playerId?: symbol
    playbackId?: symbol
    controllerMessageId?: string
    completeController?: () => Promise<void>
    ended?: boolean
    nextControllerRefresh?: number
    refreshQueued?: boolean
    refreshPanel?: () => void
    panelFailures?: number
    lyricsMessageId?: string
    preload?: { timer?: NodeJS.Timeout; run: () => Promise<void> }
    progressUpdater?: NodeJS.Timeout
    queueEndAnnounced?: boolean
    queueEndTimeout?: NodeJS.Timeout
}

/**
 * Stores Paper-owned music state independently from the underlying player implementation.
 */
export class MusicSessionManager {
    // Subscribers outlive individual tracks, including idle → playing transitions.
    private readonly listeners = new Map<string, Set<() => void>>()
    subscribe(guildId: string, listener: () => void) {
        const group = this.listeners.get(guildId) ?? new Set<() => void>()
        this.listeners.set(guildId, group)
        group.add(listener)
        return () => {
            group.delete(listener)
            if (!group.size && this.listeners.get(guildId) === group) this.listeners.delete(guildId)
        }
    }
    retireCheckpoint?: (guildId: string) => void
    checkpoint?: (guildId: string) => void
    changed(guildId: string) {
        this.peek(guildId)?.refreshPanel?.()
        this.checkpoint?.(guildId)
        this.listeners.get(guildId)?.forEach((listener) => listener())
    }

    private readonly sessions = new Map<string, MusicSession>()

    private readonly pending = new Map<string, Promise<void>>()

    peek(guildId: string): MusicSession | undefined {
        return this.sessions.get(guildId)
    }

    // Invalidate work synchronously, even while a Discord request is still pending.
    begin(guildId: string, playerId: symbol, playbackId?: symbol): MusicSession {
        const previous = this.peek(guildId)
        // A continuous playlist reuses its panel. Only retire it on a real teardown.
        const reuse = previous?.playerId === playerId
        const complete = previous?.completeController
        if (previous && reuse) previous.completeController = undefined
        this.cleanup(guildId)
        const session = this.get(guildId)
        session.playerId = playerId
        session.playbackId = playbackId
        if (reuse) {
            session.completeController = complete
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
        const trace = musicTrace.getStore()
        const queued = Date.now()
        const result = (this.pending.get(guildId) ?? Promise.resolve()).then(() => {
            if (trace && !trace.finished) trace.queueMs = (trace.queueMs ?? 0) + Date.now() - queued
            return work()
        })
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

    scheduleLyrics(session: MusicSession, paused = false) {
        const task = session.preload
        if (!task) return
        clearTimeout(task.timer)
        if (paused || session.ended) return
        task.timer = setTimeout(() => {
            if (
                this.peek(session.guildId) !== session ||
                session.ended ||
                session.preload !== task
            ) {
                return
            }
            void task.run().catch(() => {
                /* A manual request can retry without blocking playback. */
            })
        }, 5000)
        task.timer.unref?.()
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
        const session = this.get(guildId)
        if (session.controllerMessageId !== messageId) session.completeController = undefined
        session.controllerMessageId = messageId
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

    // Called inside the guild queue. A concurrent teardown may already have
    // scheduled another check, so release the edit only after Discord confirms it.
    async finishController(session: MusicSession): Promise<void> {
        if (this.peek(session.guildId) === session) this.clearProgressUpdater(session.guildId)
        clearTimeout(session.preload?.timer)
        session.preload = undefined
        session.ended = true
        await session.completeController?.()
        session.completeController = undefined
        session.controllerMessageId = undefined
    }

    async drain(): Promise<void> {
        await Promise.all(this.pending.values())
    }

    cleanupAll(): void {
        for (const guildId of this.sessions.keys()) this.cleanup(guildId)
    }

    cleanup(guildId: string): void {
        this.clearProgressUpdater(guildId)
        this.clearQueueEndTimeout(guildId)
        const session = this.peek(guildId)
        clearTimeout(session?.preload?.timer)
        this.sessions.delete(guildId)
        if (session?.completeController) {
            void this.serialize(guildId, () => this.finishController(session))
        }
    }
}

export default MusicSessionManager
