import fastifyRateLimit from '@fastify/rate-limit'
import { registerAnnouncements } from './routes/announcements.js'
import { timingSafeEqual } from 'node:crypto'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { Logger } from '@/libs/utils/logger.js'
import fastifyCors from '@fastify/cors'
import Fastify, { type FastifyInstance } from 'fastify'

import { createRateLimiter } from './rateLimit.js'
import { registerCoreRoutes } from './routes/core.js'
import { registerGiveawayRoutes } from './routes/giveaways.js'
import { registerMusicRoutes } from './routes/music.js'

export class ApiServer {
    private fastify: FastifyInstance

    constructor(client: PaperClient) {
        this.fastify = Fastify({ logger: true, bodyLimit: 64 * 1024 })
        this.setupCors()
        this.setupAuthentication()
        const rateLimit = createRateLimiter()
        // Authenticate before trusting the forwarded identity. Keep the shared bounded
        // preHandler as a second guard across methods and per-route LRU evictions.
        void this.fastify.register(fastifyRateLimit, {
            global: false,
            cache: 1000,
            keyGenerator: (req) => {
                const id = req.headers['x-discord-id']
                return typeof id === 'string' && /^\d{17,20}$/.test(id) ? id : req.ip
            },
            errorResponseBuilder: () => ({ statusCode: 429, message: '請求過於頻繁，請稍後再試' })
        })
        void this.fastify.register(async (app) => {
            registerAnnouncements(app, client, rateLimit)
            registerCoreRoutes(app, client, rateLimit)
            registerGiveawayRoutes(app, client, rateLimit)
            registerMusicRoutes(app, client, rateLimit)
        })
    }

    private setupCors() {
        const allowedOrigins = [
            process.env.PAPER_DASHBOARD_URL,
            process.env.GO_API_URL ?? 'http://localhost:8080'
        ].filter((origin): origin is string => Boolean(origin))

        this.fastify.register(fastifyCors, {
            origin: allowedOrigins,
            methods: ['GET', 'POST', 'PUT', 'DELETE'],
            credentials: true
        })
    }

    /** Protect internal endpoints with a server-to-server Bearer secret. */
    private setupAuthentication() {
        this.fastify.addHook('onRequest', async (request, reply) => {
            if (request.method === 'OPTIONS') return

            const path = request.url.split('?')[0] ?? ''
            if (path === '/health') return

            const expectedSecret = process.env.PAPER_API_SECRET
            if (!expectedSecret) {
                this.fastify.log.error('PAPER_API_SECRET is not configured')
                return reply.code(503).send({ message: 'API authentication is not configured' })
            }

            const authorization = request.headers.authorization
            const suppliedSecret =
                typeof authorization === 'string' && authorization.startsWith('Bearer ')
                    ? authorization.slice('Bearer '.length)
                    : ''
            const expected = Buffer.from(expectedSecret)
            const supplied = Buffer.from(suppliedSecret)

            if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
                return reply.code(401).send({ message: 'Unauthorized' })
            }
        })
    }

    async start() {
        const port = process.env.PORT ? Number.parseInt(process.env.PORT, 10) : 3001
        const host = process.env.PAPER_API_PROBE === 'true' ? '127.0.0.1' : '0.0.0.0'

        try {
            await this.fastify.listen({ port, host })
            Logger.info(`機器人的 API 伺服器在： ${host}:${port}`)
            Logger.info(`環境： ${process.env.NODE_ENV || 'development'}`)
        } catch (error) {
            this.fastify.log.error(error)
            throw error
        }
    }

    async close(): Promise<void> {
        await this.fastify.close()
    }
}
