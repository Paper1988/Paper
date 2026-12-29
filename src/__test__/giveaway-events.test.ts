import assert from 'node:assert/strict'
import { mock } from 'node:test'
import Fastify from 'fastify'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import Giveaway from '@/Structures/Schemas/Giveaway.js'
import { registerGiveawayRoutes } from '@/api/routes/giveaways.js'
import { giveawayChanged, subscribeGiveaways } from '@/Systems/GiveawayEvents.js'
import { participate } from '@/Systems/GiveawayLifecycle.js'

describe('Giveaway live updates', () => {
    const guildId = '111111111111111111',
        id = '222222222222222222'
    const change = { guildId, channelId: 'visible', hostedBy: id }
    it('only publishes committed participation and releases listeners', async () => {
        let count = 0
        const stop = subscribeGiveaways(guildId, () => count++)
        let saved = false
        mock.method(Giveaway, 'findOneAndUpdate', async () => (saved ? change : null))
        try {
            await participate(guildId, 'm', id, false)
            assert.equal(count, 0)
            saved = true
            await participate(guildId, 'm', id, false)
            await participate(guildId, 'm', id, true)
            assert.equal(count, 2)
        } finally {
            stop()
            mock.restoreAll()
        }
        giveawayChanged(change)
        assert.equal(count, 2)
    })
    it('streams only permitted invalidations and closes on membership loss', async () => {
        const app = Fastify()
        let admin = false
        const guild = {
            members: { cache: new Map() },
            channels: {
                cache: new Map([
                    ['visible', { permissionsFor: () => ({ has: () => true }) }],
                    ['hidden', { permissionsFor: () => ({ has: () => false }) }]
                ])
            }
        }
        guild.members.cache.set(id, { id, guild, permissions: { has: () => admin } })
        const client = {
            isReady: () => true,
            guilds: { cache: new Map([[guildId, guild]]) }
        } as unknown as PaperClient
        registerGiveawayRoutes(app, client, () => async () => {})
        const url = '/api/guilds/' + guildId + '/giveaways/events'
        try {
            assert.equal((await app.inject({ url })).statusCode, 401)
            const address = await app.listen({ host: '127.0.0.1', port: 0 })
            const response = await fetch(address + url, {
                headers: { 'x-discord-id': id },
                signal: AbortSignal.timeout(3000)
            })
            assert.equal(response.status, 200)
            assert.match(response.headers.get('content-type')!, /event-stream/)
            giveawayChanged({ ...change, guildId: 'other' })
            giveawayChanged({ ...change, hostedBy: 'other' })
            giveawayChanged(change)
            admin = true
            giveawayChanged({ ...change, channelId: 'hidden' })
            giveawayChanged({ ...change, hostedBy: 'other' })
            guild.members.cache.clear()
            giveawayChanged(change)
            assert.equal(
                await response.text(),
                'event: ready\ndata: {}\n\n' + 'event: change\ndata: {}\n\n'.repeat(2)
            )
        } finally {
            await app.close()
        }
    })
})
