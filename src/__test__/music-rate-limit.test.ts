import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { PaperClient } from '../Structures/classes/PaperClient.js'
import { ApiServer } from '../api/server.js'

describe('Music API rate limits', () => {
    const secret = 'test-api-secret'
    const previousSecret = process.env.PAPER_API_SECRET
    const userId = '123456789012345678'
    const prefix = '/api/guilds/test-guild/music'
    const routes = [
        ['GET', 'queue'],
        ['POST', 'skip'],
        ['POST', 'pause'],
        ['POST', 'resume'],
        ['DELETE', 'queue']
    ] as const

    let app: FastifyInstance
    let guildChecks: number

    beforeEach(() => {
        process.env.PAPER_API_SECRET = secret
        guildChecks = 0
        const client = {
            isReady: () => {
                guildChecks++
                return true
            },
            guilds: { cache: new Map([['test-guild', { ownerId: userId }]]) }
        } as unknown as PaperClient
        app = new ApiServer(client)['fastify']
        app.log.level = 'silent'
    })

    afterEach(async () => {
        try {
            await app.close()
        } finally {
            if (previousSecret === undefined) delete process.env.PAPER_API_SECRET
            else process.env.PAPER_API_SECRET = previousSecret
        }
    })

    for (const [method, route] of routes) {
        it(
            'rejects excess ' + method + ' ' + route + ' requests before guild authorization',
            async () => {
                const request = {
                    method,
                    url: prefix + '/' + route,
                    headers: { authorization: 'Bearer ' + secret, 'x-discord-id': userId }
                }
                const expectedStatus = method === 'GET' ? 200 : 400
                for (let count = 0; count < 30; count++) {
                    assert.equal((await app.inject(request)).statusCode, expectedStatus)
                }
                const limited = await app.inject(request)
                assert.equal(limited.statusCode, 429)
                assert.ok(limited.headers['retry-after'])
                assert.equal(guildChecks, 30)

                const nextClient = await app.inject({ ...request, remoteAddress: '192.0.2.1' })
                assert.equal(nextClient.statusCode, expectedStatus)
                assert.equal(guildChecks, 31)
            }
        )
    }

    it('keeps the health endpoint outside the music limit', async () => {
        for (let count = 0; count < 31; count++) {
            const response = await app.inject({ method: 'GET', url: '/health' })
            assert.equal(response.statusCode, 200)
            assert.equal(response.headers['x-ratelimit-limit'], undefined)
        }
    })
})
