import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import MusicDB from '@/Structures/Schemas/MusicDB.js'
import { ApiServer } from '@/api/server.js'

describe('Dashboard music integration', () => {
    it('enforces authentication, membership, DJ policy and per-route limits', async () => {
        const guildId = '123456789012345678'
        const id = '234567890123456789'
        const roles = new Set<string>()
        const member = { id, roles: { cache: roles } }
        const guild = {
            members: {
                cache: new Map([[id, member]]),
                fetch: async () => {
                    throw new Error('Unknown member')
                }
            }
        }
        const currentTrack = { requesterId: 'other', playbackSource: 'soundcloud' }
        let pauses = 0
        const client = {
            isReady: () => true,
            guilds: { cache: new Map([[guildId, guild]]) },
            musicManager: {
                getPlayer: async () => ({ currentTrack, playing: true, queue: [], position: 123 }),
                pause: async () => {
                    pauses++
                }
            }
        } as unknown as PaperClient
        const server = new ApiServer(client)
        const app = (server as unknown as { fastify: FastifyInstance }).fastify
        const secret = process.env.PAPER_API_SECRET
        const findOne = MusicDB.findOne
        const settings = { DJModeEnabled: true, DJRoleID: 'dj' }
        const headers = { authorization: 'Bearer test', 'x-discord-id': id }
        const base = `/api/guilds/${guildId}/music`
        const pause = () => app.inject({ method: 'POST', url: base + '/pause', headers })
        try {
            process.env.PAPER_API_SECRET = 'test'
            MusicDB.findOne = (async () => settings) as unknown as typeof findOne
            assert.equal((await app.inject('/health')).statusCode, 200)
            assert.equal((await app.inject('/api/bot-status')).statusCode, 401)
            assert.equal(
                (await app.inject({ url: '/api/guilds/bad/music/queue', headers })).statusCode,
                400
            )
            const outsider = { ...headers, 'x-discord-id': '345678901234567890' }
            assert.equal(
                (await app.inject({ url: base + '/queue', headers: outsider })).statusCode,
                403
            )
            const queue = (await app.inject({ url: base + '/queue', headers })).json()
            assert.equal(queue.canControl, false)
            assert.equal(queue.currentTrack.playbackSource, 'soundcloud')
            assert.equal(queue.position, 123)
            assert.equal((await pause()).statusCode, 403)
            assert.equal(pauses, 0)
            roles.add('dj')
            assert.equal((await pause()).statusCode, 200)
            roles.clear()
            currentTrack.requesterId = id
            assert.equal((await pause()).statusCode, 200)
            currentTrack.requesterId = 'other'
            settings.DJModeEnabled = false
            assert.equal((await pause()).statusCode, 200)
            assert.equal(pauses, 3)
            for (let i = 4; i < 30; i++) assert.equal((await pause()).statusCode, 200)
            const limited = await pause()
            assert.equal(limited.statusCode, 429)
            assert.ok(limited.headers['retry-after'])
            assert.equal((await app.inject({ url: base + '/queue', headers })).statusCode, 200)
        } finally {
            MusicDB.findOne = findOne
            if (secret === undefined) delete process.env.PAPER_API_SECRET
            else process.env.PAPER_API_SECRET = secret
            await server.close()
        }
    })
})
