import { randomUUID } from 'node:crypto'
import mongoose from 'mongoose'
import EmailConversation from '../Structures/Schemas/EmailConversation.js'
import EmailEvent, { type IEmailEvent } from '../Structures/Schemas/EmailEvent.js'
import EmailMessage from '../Structures/Schemas/EmailMessage.js'
import { EmailConversationService, validateInboundEmail } from './EmailConversationService.js'
import { EmailService, EmailServiceError } from './EmailService.js'

const MAX_ATTEMPTS = 5
const LEASE_MS = 60_000
const RETRY_BASE_MS = 5_000

export type WorkerResult = 'processed' | 'idle' | 'lost-lease' | 'retried' | 'failed'
type ClaimedEmailEvent = IEmailEvent & { _id: mongoose.Types.ObjectId }
const majorityWrite = { w: 'majority' } as const

class LeaseLostError extends Error {}

function activeLease(event: ClaimedEmailEvent) {
    return {
        _id: event._id,
        status: 'processing' as const,
        leaseToken: event.leaseToken,
        leaseUntil: { $gt: new Date() }
    }
}

export function retryDelayForAttempt(attempt: number): number {
    return RETRY_BASE_MS * 2 ** Math.max(0, attempt - 1)
}

export class EmailWorker {
    private indexesReady?: Promise<void>

    constructor(
        private readonly emailService: Pick<EmailService, 'getReceivedEmail'> = new EmailService(),
        private readonly conversations = new EmailConversationService()
    ) {}

    /** Atomically claims due work and also recovers an expired lease. */
    async claimOne(now = new Date(), providerEmailId?: string): Promise<ClaimedEmailEvent | null> {
        const target = providerEmailId === undefined ? {} : { providerEmailId }
        await EmailEvent.updateMany(
            {
                ...target,
                status: 'processing',
                leaseUntil: { $lte: now },
                attempts: { $gte: MAX_ATTEMPTS }
            },
            {
                $set: { status: 'failed', lastErrorCode: 'lease_expired' },
                $unset: { leaseToken: 1, leaseUntil: 1 }
            },
            { writeConcern: majorityWrite }
        )
        const leaseToken = randomUUID()
        return EmailEvent.findOneAndUpdate(
            {
                ...target,
                attempts: { $lt: MAX_ATTEMPTS },
                $or: [
                    { status: 'pending', nextRetryAt: { $lte: now } },
                    { status: 'processing', leaseUntil: { $lte: now } }
                ]
            },
            {
                $set: {
                    status: 'processing',
                    leaseToken,
                    leaseUntil: new Date(now.getTime() + LEASE_MS)
                },
                $inc: { attempts: 1 }
            },
            { returnDocument: 'after', sort: { createdAt: 1, _id: 1 }, writeConcern: majorityWrite }
        ).exec()
    }

    async processNext(providerEmailId?: string): Promise<WorkerResult> {
        await this.ensureIndexes()
        const event = await this.claimOne(new Date(), providerEmailId)
        if (!event) return 'idle'
        try {
            const received = await this.emailService.getReceivedEmail(event.providerEmailId)
            const email = validateInboundEmail(received, event.mailbox)
            const completed = await this.complete(event, email)
            return completed ? 'processed' : 'lost-lease'
        } catch (error) {
            if (error instanceof LeaseLostError) return 'lost-lease'
            return this.recordFailure(event, error)
        }
    }

    /** Processes a bounded batch for the manual runner; this never starts itself. */
    async runUntilIdle(
        limit = 100,
        providerEmailId?: string
    ): Promise<Record<WorkerResult, number>> {
        const results: Record<WorkerResult, number> = {
            processed: 0,
            idle: 0,
            'lost-lease': 0,
            retried: 0,
            failed: 0
        }
        for (let index = 0; index < limit; index++) {
            const result = await this.processNext(providerEmailId)
            results[result]++
            if (result === 'idle') break
        }
        return results
    }

    private async complete(
        event: ClaimedEmailEvent,
        email: ReturnType<typeof validateInboundEmail>
    ): Promise<boolean> {
        const session = await mongoose.startSession()
        try {
            return await session.withTransaction(
                async () => {
                    const active = await EmailEvent.exists(activeLease(event)).session(session)
                    if (!active) return false

                    const existing = await EmailMessage.findOne({
                        direction: 'inbound',
                        providerEmailId: event.providerEmailId
                    })
                        .session(session)
                        .select('mailbox')
                        .lean()
                    if (existing && existing.mailbox !== email.mailbox) {
                        throw new Error('Stored message mailbox does not match the event')
                    }
                    if (!existing) {
                        const conversationId = await this.conversations.findOrCreate(email, session)
                        await EmailMessage.create(
                            [
                                {
                                    conversationId,
                                    mailbox: email.mailbox,
                                    direction: 'inbound',
                                    providerEmailId: event.providerEmailId,
                                    messageId: email.messageId,
                                    inReplyTo: email.inReplyTo,
                                    references: email.references,
                                    from: email.from,
                                    to: email.to,
                                    cc: email.cc,
                                    replyTo: email.replyTo,
                                    subject: email.subject,
                                    text: email.text,
                                    html: email.html,
                                    attachments: email.attachments.map((attachment) => ({
                                        providerAttachmentId: attachment.id,
                                        filename: attachment.filename ?? undefined,
                                        contentType: attachment.content_type,
                                        size: attachment.size,
                                        contentId: attachment.content_id ?? undefined
                                    })),
                                    deliveryStatus: 'received',
                                    occurredAt: email.occurredAt
                                }
                            ],
                            { session }
                        )
                        await EmailConversation.updateOne(
                            { _id: conversationId },
                            {
                                $max: { lastMessageAt: email.occurredAt },
                                $set: { status: 'unread' }
                            },
                            { session }
                        )
                    }
                    const updated = await EmailEvent.updateOne(
                        activeLease(event),
                        {
                            $set: { status: 'processed', processedAt: new Date() },
                            $unset: { leaseToken: 1, leaseUntil: 1, lastErrorCode: 1 }
                        },
                        { session }
                    )
                    if (updated.matchedCount !== 1) throw new LeaseLostError()
                    return true
                },
                { readPreference: 'primary', writeConcern: majorityWrite }
            )
        } finally {
            await session.endSession()
        }
    }

    private ensureIndexes(): Promise<void> {
        if (!this.indexesReady) {
            // These indexes enforce idempotency even when autoIndex is disabled.
            this.indexesReady = Promise.all([
                EmailEvent.createIndexes(),
                EmailConversation.createIndexes(),
                EmailMessage.createIndexes()
            ])
                .then(() => undefined)
                .catch((error: unknown) => {
                    this.indexesReady = undefined
                    throw error
                })
        }
        return this.indexesReady
    }

    private async recordFailure(event: ClaimedEmailEvent, error: unknown): Promise<WorkerResult> {
        // A stale worker must never alter an event claimed by another worker.
        if (!event.leaseToken) return 'lost-lease'
        const failed =
            event.attempts >= MAX_ATTEMPTS ||
            (error instanceof EmailServiceError && !error.retryable)
        const update = failed
            ? {
                  $set: { status: 'failed', lastErrorCode: errorCode(error) },
                  $unset: { leaseToken: 1, leaseUntil: 1 }
              }
            : {
                  $set: {
                      status: 'pending',
                      lastErrorCode: errorCode(error),
                      nextRetryAt: new Date(Date.now() + retryDelayForAttempt(event.attempts))
                  },
                  $unset: { leaseToken: 1, leaseUntil: 1 }
              }
        const result = await EmailEvent.updateOne(activeLease(event), update, {
            writeConcern: majorityWrite
        })
        return result.matchedCount === 1 ? (failed ? 'failed' : 'retried') : 'lost-lease'
    }
}

function errorCode(error: unknown): string {
    if (error instanceof EmailServiceError)
        return error.status === null ? 'provider_network' : 'provider_' + error.status
    return 'email_processing_failed'
}
