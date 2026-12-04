import assert from 'node:assert/strict'
import { EmailService, EmailServiceError } from '../Systems/EmailService.js'

describe('EmailService', () => {
    const keys = ['RESEND_RECEIVING_API_KEY', 'RESEND_SENDING_API_KEY', 'RESEND_FROM_ADDRESS'] as const
    const previous = keys.map((key) => process.env[key])

    beforeEach(() => {
        process.env.RESEND_RECEIVING_API_KEY = 'test-read'
        process.env.RESEND_SENDING_API_KEY = 'test-send'
        process.env.RESEND_FROM_ADDRESS = 'Support <support@example.test>'
    })

    afterEach(() => {
        keys.forEach((key, index) => {
            const value = previous[index]
            if (value === undefined) delete process.env[key]
            else process.env[key] = value
        })
    })

    it('retrieves received mail with the receiving key', async () => {
        const service = new EmailService(async (url, options) => {
            assert.equal(String(url), 'https://api.resend.com/emails/receiving/email-1?html_format=cid')
            assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer test-read')
            return Response.json({
                id: 'email-1', from: 'sender@example.test', to: ['support@example.test'],
                subject: 'Hello', created_at: '2026-01-01T00:00:00Z', text: 'Body',
                html: null, headers: {}, message_id: '<test@example.test>', reply_to: [], attachments: []
            })
        })
        assert.equal((await service.getReceivedEmail('email-1')).text, 'Body')
    })

    it('sends with the sending key and stable idempotency key', async () => {
        const service = new EmailService(async (url, options) => {
            assert.equal(String(url), 'https://api.resend.com/emails')
            const headers = new Headers(options?.headers)
            assert.equal(headers.get('authorization'), 'Bearer test-send')
            assert.equal(headers.get('idempotency-key'), 'case-1/ack')
            assert.equal(options?.method, 'POST')
            assert.equal(JSON.parse(String(options?.body)).from, process.env.RESEND_FROM_ADDRESS)
            return Response.json({ id: 'sent-1' })
        })
        assert.deepEqual(await service.sendEmail({
            to: 'sender@example.test', subject: 'Acknowledgement', text: 'Received',
            idempotencyKey: 'case-1/ack'
        }), { id: 'sent-1' })
    })

    it('classifies rate limits without exposing response contents', async () => {
        const service = new EmailService(async () => new Response('private content', { status: 429 }))
        await assert.rejects(service.getReceivedEmail('email-1'), (error: unknown) =>
            error instanceof EmailServiceError && error.retryable &&
            error.status === 429 && !error.message.includes('private content'))
    })

    it('does not make a request without the receiving key', async () => {
        delete process.env.RESEND_RECEIVING_API_KEY
        const service = new EmailService(async () => { throw new Error('Unexpected request') })
        await assert.rejects(service.getReceivedEmail('email-1'), /not configured/)
    })

    it('rejects malformed email IDs before accessing the provider', async () => {
        const service = new EmailService(async () => { throw new Error('Unexpected request') })
        await assert.rejects(service.getReceivedEmail('../secret'), /Invalid email ID/)
    })
})
