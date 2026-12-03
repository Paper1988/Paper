import assert from 'node:assert/strict'
import { mock } from 'node:test'
import EmailConversation from '../Structures/Schemas/EmailConversation.js'
import EmailEvent from '../Structures/Schemas/EmailEvent.js'
import EmailMessage from '../Structures/Schemas/EmailMessage.js'
import { EmailServiceError } from '../Systems/EmailService.js'
import { EmailWorker } from '../Systems/EmailWorker.js'

describe('EmailWorker failure handling', () => {
    afterEach(() => mock.restoreAll())

    function failAttempt(attempts: number, error: Error, matchedCount = 1) {
        for (const model of [EmailEvent, EmailConversation, EmailMessage]) {
            mock.method(model, 'createIndexes', async () => undefined)
        }
        const event = new EmailEvent({
            providerEmailId: 'test-email',
            leaseToken: 'test-token',
            attempts
        })
        const worker = new EmailWorker({
            async getReceivedEmail() {
                throw error
            }
        })
        mock.method(worker, 'claimOne', async () => event)
        const write = mock.fn(
            async (
                _filter: { status: string; leaseToken: string; leaseUntil: { $gt: Date } },
                _update: { $set: { status: string; lastErrorCode: string; nextRetryAt?: Date } }
            ) => ({ matchedCount })
        )
        mock.method(EmailEvent, 'updateOne', write)
        return { worker, write }
    }

    it('schedules a retry and fences the write by token and expiry', async () => {
        const { worker, write } = failAttempt(2, new EmailServiceError(429, true))
        const before = Date.now()
        assert.equal(await worker.processNext(), 'retried')
        const [filter, update] = write.mock.calls[0]!.arguments
        assert.equal(filter.status, 'processing')
        assert.equal(filter.leaseToken, 'test-token')
        assert.ok(filter.leaseUntil.$gt.getTime() >= before)
        assert.equal(update.$set.status, 'pending')
        assert.equal(update.$set.lastErrorCode, 'provider_429')
        assert.ok(update.$set.nextRetryAt)
        assert.ok(update.$set.nextRetryAt.getTime() >= before + 10_000)
    })

    it('fails the fifth attempt and records only a safe error code', async () => {
        const { worker, write } = failAttempt(5, new Error('internal payload'))
        assert.equal(await worker.processNext(), 'failed')
        const [, update] = write.mock.calls[0]!.arguments
        assert.deepEqual(update.$set, {
            status: 'failed',
            lastErrorCode: 'email_processing_failed'
        })
    })

    it('fails a permanent provider error on the first attempt', async () => {
        const { worker } = failAttempt(1, new EmailServiceError(404, false))
        assert.equal(await worker.processNext(), 'failed')
    })

    it('returns lost-lease when the fenced write no longer matches', async () => {
        const { worker } = failAttempt(1, new EmailServiceError(null, true), 0)
        assert.equal(await worker.processNext(), 'lost-lease')
    })
})
