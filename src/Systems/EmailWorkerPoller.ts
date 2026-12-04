import { Logger } from '@/libs/utils/logger.js'
import mongoose, { type Connection } from 'mongoose'
import type { EmailWorker } from './EmailWorker.js'

export class EmailWorkerPoller {
    private state: 'idle' | 'running' | 'stopped' = 'idle'
    private timer?: NodeJS.Timeout
    private inFlight?: Promise<void>
    private transactionsSupported = false
    private reportedFailure = false

    constructor(
        private readonly connection: Pick<Connection, 'readyState' | 'once' | 'off' | 'db'>,
        private readonly worker: Pick<EmailWorker, 'processNext'>,
        private readonly pollIntervalMs = 5_000
    ) {}

    start(): void {
        if (this.state !== 'idle') return
        this.state = 'running'
        if (this.connection.readyState === mongoose.STATES.connected) {
            this.startPolling()
        } else {
            this.connection.once('connected', this.startPolling)
        }
    }

    stop(): Promise<void> {
        this.state = 'stopped'
        this.connection.off('connected', this.startPolling)
        clearTimeout(this.timer)
        return this.inFlight ?? Promise.resolve()
    }

    private readonly startPolling = () => this.schedule(0)

    private schedule(delay: number): void {
        if (this.state !== 'running') return
        this.timer = setTimeout(() => {
            this.inFlight = this.poll()
        }, delay).unref()
    }

    private canPoll(): boolean {
        return this.state === 'running' && this.connection.readyState === mongoose.STATES.connected
    }

    private async poll(): Promise<void> {
        let delay = this.pollIntervalMs
        try {
            if (!this.canPoll()) return
            if (!this.transactionsSupported) {
                const topology = await this.connection.db?.admin().command({ hello: 1 })
                this.transactionsSupported = Boolean(
                    topology?.setName || topology?.msg === 'isdbgrid'
                )
                if (!this.transactionsSupported) {
                    this.warnOnce('Email Worker needs a MongoDB replica set or sharded cluster.')
                    return
                }
            }
            if (!this.canPoll()) return
            const result = await this.worker.processNext()
            this.reportedFailure = false
            if (result !== 'idle') delay = 0
        } catch {
            this.warnOnce('Email Worker polling failed. Retrying on the next poll.')
        } finally {
            this.schedule(delay)
        }
    }

    private warnOnce(message: string): void {
        if (this.reportedFailure) return
        this.reportedFailure = true
        // MongoDB and provider errors may include credentials or email data.
        Logger.warn(message)
    }
}
