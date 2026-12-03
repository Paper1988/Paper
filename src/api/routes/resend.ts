import { createHmac, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance } from 'fastify'

const WINDOW_SECONDS = 300
import { MongoEmailEventStore, type EmailEventStore } from '../../Systems/EmailEventStore.js'

export function registerResendRoutes(fastify: FastifyInstance, store: EmailEventStore = new MongoEmailEventStore()) {
    // Keep the raw JSON parser scoped to this plugin.
    fastify.register(async (scope) => {
        scope.removeContentTypeParser('application/json')
        scope.addContentTypeParser(
            'application/json',
            { parseAs: 'buffer' },
            (_req, body, done) => {
                done(null, body)
            }
        )

        scope.post('/webhooks/resend', { bodyLimit: 256 * 1024 }, async (request, reply) => {
            const secret = process.env.RESEND_WEBHOOK_SECRET
            const recipient = process.env.RESEND_INBOUND_ADDRESS?.trim().toLowerCase()
            if (!secret?.startsWith('whsec_') || !recipient) {
                return reply.code(503).send({ message: 'Webhook not configured' })
            }
            const id = request.headers['svix-id']
            const timestamp = request.headers['svix-timestamp']
            const signature = request.headers['svix-signature']
            const raw = request.body
            if (
                typeof id !== 'string' ||
                typeof timestamp !== 'string' ||
                typeof signature !== 'string' ||
                !Buffer.isBuffer(raw) ||
                !/^\d+$/.test(timestamp)
            )
                return reply.code(401).send({ message: 'Invalid signature' })

            const now = Math.floor(Date.now() / 1000)
            const key = Buffer.from(secret.slice(6), 'base64')
            if (key.length === 0 || Math.abs(now - Number(timestamp)) > WINDOW_SECONDS) {
                return reply.code(401).send({ message: 'Invalid signature' })
            }
            const expected = createHmac('sha256', key)
                .update(id + '.' + timestamp + '.')
                .update(raw)
                .digest()
            const valid = signature.split(' ').some((part) => {
                if (!part.startsWith('v1,')) return false
                const supplied = Buffer.from(part.slice(3), 'base64')
                return supplied.length === expected.length && timingSafeEqual(supplied, expected)
            })
            if (!valid) return reply.code(401).send({ message: 'Invalid signature' })

            let event: {
                type?: unknown
                data?: { email_id?: unknown; from?: unknown; to?: unknown; subject?: unknown }
            }
            try {
                event = JSON.parse(raw.toString('utf8'))
                if (!event || typeof event !== 'object') throw new Error('Invalid event')
            } catch {
                return reply.code(400).send({ message: 'Invalid event' })
            }
            if (event.type !== 'email.received') return reply.send({ ok: true, ignored: true })
            const data = event.data
            if (
                !data ||
                typeof data.email_id !== 'string' ||
                !/^[a-zA-Z0-9_-]{1,128}$/.test(data.email_id) ||
                typeof data.from !== 'string' ||
                typeof data.subject !== 'string' ||
                !Array.isArray(data.to) ||
                !data.to.every((to) => typeof to === 'string')
            ) {
                return reply.code(400).send({ message: 'Invalid event' })
            }
            if (!data.to.some((to: string) => to.trim().toLowerCase() === recipient)) {
                return reply.send({ ok: true, ignored: true })
            }
            try {
                const result = await store.enqueue({
                    eventId: id,
                    providerEmailId: data.email_id,
                    eventType: 'email.received',
                    mailbox: recipient
                })
                if (result === 'duplicate') return reply.send({ ok: true, duplicate: true })
                request.log.info('Verified support email event persisted')
                return reply.send({ ok: true })
            } catch {
                request.log.error('Unable to persist support email event')
                return reply.code(503).send({ message: 'Email event storage unavailable' })
            }
        })
    })
}
