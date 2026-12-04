import { createHmac } from 'node:crypto'
import assert from 'node:assert/strict'
import Fastify, { type FastifyInstance } from 'fastify'
import type { IncomingEmailEvent } from '../Systems/EmailEventStore.js'
import { registerResendRoutes } from '../api/routes/resend.js'

describe('Resend webhook', () => {
    let app: FastifyInstance
    let events: Map<string, IncomingEmailEvent>
    let storageFails: boolean
    const key = Buffer.from('test-key-for-webhook-signatures')
    const recipient = 'support@example.test'
    const oldSecret = process.env.RESEND_WEBHOOK_SECRET
    const oldRecipient = process.env.RESEND_INBOUND_ADDRESS

    beforeEach(async () => {
        process.env.RESEND_WEBHOOK_SECRET = 'whsec_' + key.toString('base64')
        process.env.RESEND_INBOUND_ADDRESS = recipient
        app = Fastify()
        events = new Map()
        storageFails = false
        registerResendRoutes(app, {
            async enqueue(event) {
                if (storageFails) throw new Error('Storage unavailable')
                if (events.has(event.providerEmailId)) return 'duplicate'
                events.set(event.providerEmailId, event)
                return 'created'
            }
        })
        await app.ready()
    })

    afterEach(async () => {
        await app.close()
        if (oldSecret === undefined) delete process.env.RESEND_WEBHOOK_SECRET
        else process.env.RESEND_WEBHOOK_SECRET = oldSecret
        if (oldRecipient === undefined) delete process.env.RESEND_INBOUND_ADDRESS
        else process.env.RESEND_INBOUND_ADDRESS = oldRecipient
    })

    const payload = (to = recipient) =>
        JSON.stringify(
            {
                type: 'email.received',
                data: {
                    email_id: 'email-1',
                    from: 'sender@example.test',
                    to: [to],
                    subject: 'Test'
                }
            },
            null,
            2
        )

    function send(body: string, options: { invalid?: boolean; stale?: boolean } = {}) {
        const id = 'msg_test'
        const timestamp = String(Math.floor(Date.now() / 1000) - (options.stale ? 600 : 0))
        const signature = createHmac('sha256', key)
            .update(id + '.' + timestamp + '.' + body)
            .digest('base64')
        return app.inject({
            method: 'POST',
            url: '/webhooks/resend',
            payload: body,
            headers: {
                'content-type': 'application/json',
                'svix-id': id,
                'svix-timestamp': timestamp,
                'svix-signature': 'v1,' + (options.invalid ? 'invalid' : signature)
            }
        })
    }

    it('accepts the original signed JSON and deduplicates the same email', async () => {
        assert.equal((await send(payload())).statusCode, 200)
        assert.equal((await send(payload())).json().duplicate, true)
        assert.equal(events.size, 1)
        assert.deepEqual(events.get('email-1'), { eventId: 'msg_test', providerEmailId: 'email-1', eventType: 'email.received', mailbox: recipient })
    })
    it('rejects invalid and stale signatures', async () => {
        assert.equal((await send(payload(), { invalid: true })).statusCode, 401)
        assert.equal((await send(payload(), { stale: true })).statusCode, 401)
        assert.equal(events.size, 0)
    })
    it('ignores other recipients', async () => {
        assert.equal((await send(payload('other@example.test'))).json().ignored, true)
        assert.equal(events.size, 0)
    })
    it('returns 503 on storage failure and accepts a retry', async () => {
        storageFails = true
        assert.equal((await send(payload())).statusCode, 503)
        assert.equal(events.size, 0)
        storageFails = false
        assert.equal((await send(payload())).statusCode, 200)
        assert.equal(events.size, 1)
    })

    it('fails closed without configuration', async () => {
        delete process.env.RESEND_WEBHOOK_SECRET
        assert.equal((await send(payload())).statusCode, 503)
    })
})
