import Fastify from 'fastify'
import { registerGiveawayRoutes } from '@/api/routes/giveaways.js'
import assert from 'node:assert/strict'
import { mock } from 'node:test'
import { claim, choose, participate, editPanel } from '@/Systems/GiveawayLifecycle.js'
import { GiveawayService } from '@/Systems/Giveaway.js'
import Giveaway from '@/Structures/Schemas/Giveaway.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'

describe('Giveaway V2', () => {
    afterEach(() => mock.restoreAll())
    it('draws unique entrants without mutating the source', () => {
        const ids = ['a', 'b', 'a']
        assert.deepEqual(choose(ids, 20).sort(), ['a', 'b'])
        assert.deepEqual(ids, ['a', 'b', 'a'])
        assert.deepEqual(choose([], 1), [])
    })
    it('guards entry and removal with guild, deadline, eligibility state and current membership', async () => {
        const update = mock.method(Giveaway, 'findOneAndUpdate', async () => null)
        for (const leave of [true, false]) {
            const before = Date.now()
            await participate('g', 'm', 'u', leave)
            const [q, op] = update.mock.calls.at(-1)!.arguments as unknown as [
                Record<string, any>,
                unknown
            ]
            assert.equal(q.guildId, 'g')
            assert.equal(q.ended, false)
            assert.ok(q.endAt.$gt.getTime() >= before)
            assert.deepEqual(q.state.$in, ['ACTIVE', null])
            assert.deepEqual(q.participants, leave ? 'u' : { $ne: 'u' })
            assert.deepEqual(
                op,
                leave ? { $pull: { participants: 'u' } } : { $addToSet: { participants: 'u' } }
            )
        }
    })
    it('restricts host operations, scopes managers to the guild and guards scheduled draws', async () => {
        const update = mock.method(Giveaway, 'findOneAndUpdate', async () => null)
        await claim('m', { id: 'host', guildId: 'g', channels: ['c'], manager: false })
        await claim('m', { id: 'admin', guildId: 'g', channels: ['c'], manager: true }, true)
        await claim('m')
        const [host, admin, automatic] = update.mock.calls.map((c) => c.arguments[0]) as Record<
            string,
            any
        >[]
        assert.equal(host!.hostedBy, 'host')
        assert.equal(admin!.guildId, 'g')
        assert.equal(admin!.hostedBy, undefined)
        assert.deepEqual(admin!.state.$in, ['ENDED', null])
        assert.equal(admin!.ended, true)
        assert.ok(automatic!.endAt.$lte instanceof Date)
        assert.equal(automatic!.ended, false)
    })
    it('serializes counter and final panel edits even on failures', async () => {
        const order: number[] = []
        await Promise.allSettled([
            editPanel('m', async () => {
                await new Promise((r) => setImmediate(r))
                order.push(1)
                throw Error()
            }),
            editPanel('m', async () => {
                order.push(2)
            })
        ])
        assert.deepEqual(order, [1, 2])
    })
    it('elects one worker and republishes persisted winners after a Discord error', async () => {
        const doc = new Giveaway({
            messageId: 'm',
            guildId: 'g',
            channelId: 'c',
            hostedBy: 'host',
            prize: 'Prize',
            winnerCount: 1,
            participants: ['1', '2'],
            ended: false
        })
        const state = { guildId: 'g', id: 'host', channels: ['c'], manager: false }
        let writes = 0
        mock.method(Giveaway, 'findOneAndUpdate', async (q: any, u: any) => {
            if (q.ended === false) {
                if (doc.state === 'DRAWING' || doc.ended) return null
                Object.assign(doc, u.$set)
            } else {
                assert.equal(q.drawId, doc.drawId)
                writes++
                Object.assign(doc, u.$set)
                doc.rounds!.push(u.$push.rounds)
            }
            return doc
        })
        mock.method(Giveaway, 'updateOne', async (_q: unknown, u: any) => {
            Object.assign(doc, u.$set)
            return { modifiedCount: 1 }
        })
        let attempts = 0
        const message = {
            embeds: [],
            edit: async () => {
                if (++attempts === 1) throw Error('offline')
            }
        }
        const service = new GiveawayService({
            channels: {
                fetch: async () => ({
                    isTextBased: () => true,
                    messages: { fetch: async () => message }
                })
            }
        } as unknown as PaperClient)
        const results = await Promise.allSettled([
            service.end('m'),
            service.end('m', state),
            service.end('m', state)
        ])
        assert.equal(results.filter((r) => r.status === 'rejected').length, 1)
        assert.equal(results.filter((r) => r.status === 'fulfilled' && r.value === null).length, 2)
        assert.equal(doc.state, 'DRAWING')
        const winners = [...doc.winners]
        await (service as any).finish(doc)
        assert.equal(doc.state, 'ENDED')
        assert.deepEqual([...doc.winners], winners)
        assert.equal(attempts, 2)
        assert.equal(writes, 1)
    })
})

describe('Giveaway API', () => {
    it('checks membership, scopes hosts, and never reports an unclaimed draw as success', async () => {
        const app = Fastify()
        const id = '123456789012345678'
        let admin = false
        const client = {
            isReady: () => true,
            guilds: {
                cache: new Map([
                    [
                        id,
                        {
                            members: {
                                cache: new Map([
                                    [
                                        id,
                                        {
                                            id,
                                            guild: { channels: { cache: new Map() } },
                                            permissions: { has: () => admin }
                                        }
                                    ]
                                ]),
                                fetch: async () => {
                                    throw Error()
                                }
                            }
                        }
                    ]
                ])
            },
            giveawaysManager: {
                end: async (_id: string, a: { manager: boolean; guildId: string; id: string }) => {
                    assert.equal(a.guildId, id)
                    assert.equal(a.id, id)
                    return a.manager ? [] : null
                }
            }
        } as unknown as PaperClient
        registerGiveawayRoutes(app, client, () => async () => {})
        const end = (user: string) =>
            app.inject({
                method: 'POST',
                url: '/api/guilds/' + id + '/giveaways/' + id + '/end',
                headers: { 'x-discord-id': user }
            })
        try {
            assert.equal((await end('222222222222222222')).statusCode, 403)
            assert.equal((await end(id)).statusCode, 409)
            admin = true
            assert.deepEqual((await end(id)).json(), { ok: true, winners: [] })
        } finally {
            await app.close()
        }
    })
})
