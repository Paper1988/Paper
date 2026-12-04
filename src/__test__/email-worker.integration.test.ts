import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import mongoose from 'mongoose'
import EmailConversation from '../Structures/Schemas/EmailConversation.js'
import EmailEvent from '../Structures/Schemas/EmailEvent.js'
import EmailMessage from '../Structures/Schemas/EmailMessage.js'
import { MongoEmailEventStore } from '../Systems/EmailEventStore.js'
import { EmailServiceError, type ReceivedEmail } from '../Systems/EmailService.js'
import { EmailWorker } from '../Systems/EmailWorker.js'

const uri = process.env.EMAIL_WORKER_TEST_MONGODB_URI
const mailbox = 'support@example.test'
const dbName = 'email_' + randomUUID().replaceAll('-', '')

function received(id: string, fields: Partial<ReceivedEmail> = {}): ReceivedEmail {
    return {
        id,
        from: 'Sender <sender@example.test>',
        to: [mailbox],
        subject: 'Synthetic test message',
        created_at: '2026-01-01T00:00:00Z',
        text: 'Synthetic body',
        html: null,
        headers: null,
        message_id: '<' + id + '@example.test>',
        reply_to: [],
        attachments: [],
        authentication: { spf: 'pass', dkim: 'pass', dmarc: 'pass' },
        ...fields
    }
}

const describeMongo = uri ? describe : describe.skip
describeMongo('EmailWorker with development MongoDB', function () {
    this.timeout(120_000)
    const store = new MongoEmailEventStore()
    const delivery = {
        getReceivedEmail: async (id: string) => received(id)
    }
    const worker = new EmailWorker(delivery)

    async function enqueue(id: string, to = mailbox) {
        return store.enqueue({
            eventId: 'event-' + id,
            providerEmailId: id,
            eventType: 'email.received',
            mailbox: to
        })
    }

    before(async () => {
        await mongoose.connect(uri!, {
            dbName,
            autoCreate: false,
            autoIndex: false,
            serverSelectionTimeoutMS: 15_000
        })
        const topology = await mongoose.connection.db!.admin().command({ hello: 1 })
        assert.ok(topology.setName, 'Use a development MongoDB replica set')
    })

    afterEach(async () => {
        if (mongoose.connection.readyState !== 1) return
        await Promise.all([
            EmailEvent.deleteMany({}),
            EmailMessage.deleteMany({}),
            EmailConversation.deleteMany({})
        ])
    })

    after(async () => {
        try {
            if (mongoose.connection.readyState === 1) {
                await Promise.all([
                    EmailEvent.collection.drop(),
                    EmailMessage.collection.drop(),
                    EmailConversation.collection.drop()
                ])
            }
        } finally {
            await mongoose.disconnect()
        }
    })

    it('claims one delivery under concurrency and recovers its expired lease', async () => {
        await enqueue('lease')
        const now = new Date()
        const claims = (await Promise.all([worker.claimOne(now), worker.claimOne(now)])).filter(
            (claim) => claim !== null
        )
        const [first] = claims
        assert.equal(claims.length, 1)
        assert.ok(first?.leaseUntil)
        assert.equal(first.attempts, 1)
        assert.equal(await worker.claimOne(new Date(first.leaseUntil.getTime() - 1)), null)
        const recovered = await worker.claimOne(first.leaseUntil)
        assert.equal(recovered?.attempts, 2)
        assert.notEqual(recovered?.leaseToken, first.leaseToken)
    })

    it('terminalizes the expired fifth lease without fetching the email again', async () => {
        await enqueue('exhausted')
        await EmailEvent.updateOne(
            { providerEmailId: 'exhausted' },
            {
                $set: {
                    status: 'processing',
                    attempts: 5,
                    leaseToken: 'expired',
                    leaseUntil: new Date(0)
                }
            }
        )
        assert.equal(await worker.processNext(), 'idle')
        const event = await EmailEvent.findOne({ providerEmailId: 'exhausted' }).orFail()
        assert.equal(event.status, 'failed')
        assert.equal(event.attempts, 5)
        assert.equal(event.lastErrorCode, 'lease_expired')
        assert.equal(event.leaseToken, undefined)
    })

    it('fences a worker whose lease expires during its provider request', async () => {
        await enqueue('stale')
        const stale = new EmailWorker({
            async getReceivedEmail(id) {
                await EmailEvent.updateOne(
                    { providerEmailId: id },
                    { $set: { leaseUntil: new Date(0) } }
                )
                return received(id)
            }
        })
        assert.equal(await stale.processNext(), 'lost-lease')
        assert.equal(await EmailMessage.countDocuments(), 0)
        assert.equal(await EmailConversation.countDocuments(), 0)
        assert.equal(await worker.processNext(), 'processed')
        assert.equal((await EmailEvent.findOne().orFail()).attempts, 2)
    })

    it('rolls back the conversation on a message error and processes the retry', async () => {
        await enqueue('rollback')
        const broken = new EmailWorker({
            async getReceivedEmail(id) {
                return received(id, {
                    attachments: [{ id: 'attachment', filename: null, content_type: '', size: 0 }]
                })
            }
        })
        assert.equal(await broken.processNext(), 'retried')
        assert.equal(await EmailConversation.countDocuments(), 0)
        assert.equal(await EmailMessage.countDocuments(), 0)
        const event = await EmailEvent.findOne().orFail()
        assert.equal(event.status, 'pending')
        assert.equal(event.leaseToken, undefined)
        assert.equal(await worker.processNext(), 'idle')
        await EmailEvent.updateOne({ _id: event._id }, { $set: { nextRetryAt: new Date(0) } })
        assert.equal(await worker.processNext(), 'processed')
        const processed = await EmailEvent.findById(event._id).orFail()
        assert.equal(processed.status, 'processed')
        assert.equal(processed.lastErrorCode, undefined)
        assert.equal((await EmailMessage.findOne().select('+text').orFail()).text, 'Synthetic body')
    })

    it('uses the existing unique indexes and leaves the inbox unchanged on replay', async () => {
        assert.equal(await enqueue('replay'), 'created')
        assert.equal(await enqueue('replay'), 'duplicate')
        assert.equal(await worker.processNext(), 'processed')
        const message = await EmailMessage.findOne().orFail()
        await assert.rejects(
            EmailMessage.create({ ...message.toObject(), _id: new mongoose.Types.ObjectId() }),
            { code: 11000 }
        )
        await EmailConversation.updateOne({ _id: message.conversationId }, { status: 'read' })
        await EmailEvent.updateOne({}, { status: 'pending' })
        assert.equal(await worker.processNext(), 'processed')
        assert.equal(await EmailConversation.countDocuments(), 1)
        assert.equal(await EmailMessage.countDocuments(), 1)
        assert.equal(
            (await EmailConversation.findById(message.conversationId).orFail()).status,
            'read'
        )
    })

    it('isolates different participants and mailboxes and refuses ambiguous references', async () => {
        const inbox = new Map<string, ReceivedEmail>()
        const worker = new EmailWorker({
            getReceivedEmail: async (id) => {
                const email = inbox.get(id)
                assert.ok(email)
                return email
            }
        })

        async function processBatch(batch: { email: ReceivedEmail; mailbox?: string }[]) {
            for (const { email } of batch) inbox.set(email.id, email)
            await EmailEvent.insertMany(
                batch.map(({ email, mailbox: to = mailbox }) => ({
                    eventId: 'event-' + email.id,
                    providerEmailId: email.id,
                    eventType: 'email.received',
                    mailbox: to
                }))
            )
            const results = await Promise.all(batch.map(() => worker.processNext()))
            assert.deepEqual(
                results,
                batch.map(() => 'processed')
            )
            const messages = await EmailMessage.find({
                providerEmailId: { $in: batch.map(({ email }) => email.id) }
            })
                .select('providerEmailId conversationId')
                .lean()
            assert.equal(messages.length, batch.length)
            return new Map(
                messages.map((message) => [
                    message.providerEmailId,
                    message.conversationId.toString()
                ])
            )
        }

        const roots = await processBatch([
            { email: received('root') },
            { email: received('second-root') }
        ])
        const root = roots.get('root')
        const second = roots.get('second-root')
        assert.ok(root && second)
        assert.notEqual(second, root)
        const replyHeaders = { 'In-Reply-To': '<root@example.test>' }
        const otherMailbox = 'other@example.test'
        const replies = await processBatch([
            { email: received('reply', { headers: replyHeaders }) },
            { email: received('unauthenticated', { headers: replyHeaders, authentication: null }) },
            {
                email: received('different-sender', {
                    headers: replyHeaders,
                    from: 'different@example.test'
                })
            },
            {
                email: received('different-mailbox', { headers: replyHeaders, to: [otherMailbox] }),
                mailbox: otherMailbox
            },
            {
                email: received('ambiguous', {
                    headers: { References: '<root@example.test> <second-root@example.test>' }
                })
            }
        ])
        assert.equal(replies.get('reply'), root)
        for (const id of [
            'unauthenticated',
            'different-sender',
            'different-mailbox',
            'ambiguous'
        ]) {
            const conversation = replies.get(id)
            assert.ok(conversation && ![root, second].includes(conversation))
        }
    })

    it('does not retry a permanent provider failure', async () => {
        await enqueue('permanent')
        const rejected = new EmailWorker({
            async getReceivedEmail() {
                throw new EmailServiceError(404, false)
            }
        })
        assert.equal(await rejected.processNext(), 'failed')
        const event = await EmailEvent.findOne().orFail()
        assert.equal(event.attempts, 1)
        assert.equal(event.lastErrorCode, 'provider_404')
    })
})
