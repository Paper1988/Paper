import EmailEvent from '../Structures/Schemas/EmailEvent.js'

export interface IncomingEmailEvent {
    eventId: string
    providerEmailId: string
    eventType: 'email.received'
    mailbox: string
}

export interface EmailEventStore {
    enqueue(event: IncomingEmailEvent): Promise<'created' | 'duplicate'>
}

export class MongoEmailEventStore implements EmailEventStore {
    private indexesReady?: Promise<void>

    private ensureIndexes(): Promise<void> {
        if (!this.indexesReady) {
            this.indexesReady = EmailEvent.createIndexes().then(() => undefined).catch((error: unknown) => {
                this.indexesReady = undefined
                throw error
            })
        }
        return this.indexesReady
    }

    async enqueue(event: IncomingEmailEvent): Promise<'created' | 'duplicate'> {
        if (EmailEvent.db.readyState !== 1) throw new Error('Email event database unavailable')
        // Explicitly ensure unique indexes even if automatic index creation is disabled.
        await this.ensureIndexes()
        const filter = { eventType: event.eventType, providerEmailId: event.providerEmailId }
        try {
            const result = await EmailEvent.updateOne(
                filter,
                { $setOnInsert: { ...event, status: 'pending', attempts: 0, nextRetryAt: new Date(), createdAt: new Date(), updatedAt: new Date() } },
                { upsert: true, runValidators: true, timestamps: false, writeConcern: { w: 'majority' } }
            )
            if (!result.acknowledged) throw new Error('Email event write not acknowledged')
            return result.upsertedCount === 1 ? 'created' : 'duplicate'
        } catch (error: unknown) {
            // Concurrent upserts can race against a unique index. Only acknowledge a
            // duplicate if the same logical event actually exists in the database.
            if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
                const existing = await EmailEvent.exists(filter).read('primary').readConcern('majority')
                if (existing) return 'duplicate'
            }
            throw error
        }
    }
}
