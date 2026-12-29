import assert from 'node:assert/strict'
import { mock } from 'node:test'
import Fastify from 'fastify'
import { Collection, ChannelType } from 'discord.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import Giveaway from '@/Structures/Schemas/Giveaway.js'
import { registerGiveawayRoutes } from '@/api/routes/giveaways.js'

describe('Giveaway management', () => {
    const id = '111111111111111111',
        base = '/api/guilds/' + id + '/giveaways'
    function setup() {
        const app = Fastify()
        let admin = true,
            fail = false
        const host = { id, username: 'host', displayAvatarURL: () => 'https://example.com/a.png' }
        const send = mock.fn(async () => ({ id, url: 'test' }))
        const channel = {
            id,
            type: ChannelType.GuildText,
            permissionsFor: () => ({ has: () => true }),
            send,
            messages: {
                edit: async () => {
                    if (fail) throw Error()
                }
            }
        }
        const guild = {
            channels: { cache: new Collection([[id, channel]]) },
            roles: { cache: new Collection() },
            members: { me: {}, cache: new Map() }
        }
        guild.members.cache.set(id, { guild, user: host, id, permissions: { has: () => admin } })
        const save = mock.fn(async () => true)
        const client = {
            isReady: () => true,
            guilds: { cache: new Map([[id, guild]]) },
            users: { fetch: async () => host },
            giveawaysManager: { saveGiveaway: save, scheduleEnd: () => {} }
        } as unknown as PaperClient
        registerGiveawayRoutes(app, client, () => async () => {})
        const doc = new Giveaway({
            guildId: id,
            channelId: id,
            messageId: id,
            hostedBy: id,
            prize: 'test',
            winnerCount: 1,
            startAt: new Date(),
            endAt: new Date(Date.now() + 600000),
            updatedAt: new Date(100)
        })
        const find = mock.method(Giveaway, 'findOne', async () => doc)
        mock.method(Giveaway, 'findOneAndUpdate', async (_q: unknown, update: any) => {
            Object.assign(doc, update.$set)
            return doc
        })
        const call = (
            path: string,
            method: 'GET' | 'PATCH' | 'POST' = 'GET',
            payload?: Record<string, unknown>
        ) => app.inject({ method, url: base + path, headers: { 'x-discord-id': id }, payload })
        return {
            app,
            doc,
            call,
            find,
            send,
            save,
            restrict: () => {
                admin = false
            },
            fail: () => {
                fail = true
            }
        }
    }
    afterEach(() => mock.restoreAll())
    it('publishes only validated manager requests with server-derived ownership', async () => {
        const f = setup()
        try {
            const input = {
                channelId: id,
                prize: 'Test',
                durationMinutes: 30,
                winnerCount: 1,
                hostedBy: 'wrong'
            }
            assert.equal(
                (await f.call('', 'POST', { ...input, requiredRoles: ['fake'] })).statusCode,
                400
            )
            assert.equal((await f.call('', 'POST', input)).statusCode, 201)
            assert.equal(
                (f.save.mock.calls[0]!.arguments as unknown as [string, { hostedBy: string }])[1]
                    .hostedBy,
                id
            )
            f.restrict()
            assert.equal((await f.call('', 'POST', input)).statusCode, 403)
            assert.equal(f.send.mock.callCount(), 1)
        } finally {
            await f.app.close()
        }
    })
    it('scopes legacy detail to visible channels and limits participant pages', async () => {
        const f = setup()
        try {
            f.restrict()
            f.doc.participants = Array.from({ length: 30 }, (_, n) => String(n))
            const detail = await f.call('/' + id)
            assert.equal(detail.json().state, 'ACTIVE')
            assert.equal(detail.json().participants, undefined)
            assert.deepEqual(f.find.mock.calls[0]!.arguments[0], {
                guildId: id,
                hostedBy: id,
                archived: { $ne: true },
                channelId: { $in: [id] },
                messageId: id
            })
            assert.equal((await f.call('/' + id + '/participants?page=2')).json().items.length, 5)
            assert.equal(
                (await f.call('/' + id, 'PATCH', { revision: 100, winnerCount: 2 })).statusCode,
                400
            )
        } finally {
            await f.app.close()
        }
    })
    it('guards stale edits and freezes the clock while paused', async () => {
        const f = setup()
        try {
            const post = (action: string) =>
                f.call('/' + id + '/' + action, 'POST', { revision: 100, minutes: 3 })
            assert.equal(
                (await f.call('/' + id, 'PATCH', { revision: 90, prize: 'stale' })).statusCode,
                409
            )
            assert.equal((await post('pause')).json().state, 'PAUSED')
            const before = f.doc.remainingMs!
            assert.equal((await post('extend')).json().remainingMs, before + 180000)
            assert.equal((await post('resume')).json().state, 'ACTIVE')
            f.fail()
            const cancelled = await post('cancel')
            assert.equal(cancelled.statusCode, 202)
            assert.equal(cancelled.json().synced, false)
            assert.equal((await post('resume')).statusCode, 409)
        } finally {
            await f.app.close()
        }
    })

    it('scopes CSV batches and resolves only displayed participant identities', async () => {
        const f = setup()
        try {
            f.restrict()
            f.doc.participants = Array.from({ length: 1001 }, (_, i) =>
                String(100000000000000000n + BigInt(i))
            )
            f.doc.winners = [f.doc.participants[1000]!]
            const csv = await f.call('/' + id + '/export?kind=participants&page=2')
            assert.equal(csv.statusCode, 200, csv.body)
            assert.equal(csv.json().total, 1001)
            assert.equal(csv.json().items.length, 1)
            assert.equal(csv.json().items[0].winner, true)
            assert.equal(csv.json().revision, 100)
            assert.equal((f.find.mock.calls[0]!.arguments[0] as any).hostedBy, id)
            assert.equal((await f.call('/' + id + '/export?kind=winners')).json().total, 1)
            assert.equal((await f.call('/' + id + '/export?kind=unknown')).statusCode, 400)
            const page = await f.call('/' + id + '/participants')
            assert.equal(Object.keys(page.json().profiles).length, 25)
            assert.equal((await f.call('/' + id + '/history')).json().timeline[0].kind, 'created')
        } finally {
            await f.app.close()
        }
    })
})
