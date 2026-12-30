import Giveaway from '@/Structures/Schemas/Giveaway.js'
import assert from 'node:assert/strict'
import { mock } from 'node:test'
import Fastify from 'fastify'
import { ChannelType, Collection } from 'discord.js'
import Plans from '@/Structures/Schemas/GiveawayPlan.js'
import { registerGiveawayRoutes } from '@/api/routes/giveaways.js'
import { publishDue } from '@/Systems/GiveawayPlanner.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'

describe('Giveaway plans', () => {
    const id = '123456789012345678'
    const planId = '123456789012345678abcdef'
    const input = {
        prize: 'Paper',
        winnerCount: 1,
        durationMinutes: 60,
        requiredRoles: [],
        blacklistedRoles: [],
        description: '',
        minAccountAge: 0,
        minServerTime: 0
    }
    afterEach(() => mock.restoreAll())
    function setup() {
        mock.method(Giveaway, 'exists', async () => null)
        let manager = true
        const send = mock.fn(async (_options: unknown) => ({ id, url: 'link' }))
        const channel = {
            messages: { fetch: async () => ({ id, author: { id: 'bot' }, url: 'test' }) },
            id,
            type: ChannelType.GuildText,
            permissionsFor: () => ({ has: () => true }),
            send
        }
        const members = new Map()
        const guild = {
            members: { me: {}, cache: members, fetch: async () => members.get(id) },
            channels: { cache: new Collection([[id, channel]]) },
            roles: { cache: new Map() }
        }
        members.set(id, { id, guild, user: { id }, permissions: { has: () => manager } })
        const save = mock.fn(async (_id: string, _body: { startAt: number; endAt: number }) => true)
        const client = {
            user: { id: 'bot' },
            isReady: () => true,
            guilds: { cache: new Map([[id, guild]]) },
            giveawaysManager: { saveGiveaway: save }
        } as unknown as PaperClient
        return {
            client,
            send,
            save,
            revoke: () => {
                manager = false
            }
        }
    }
    it('keeps drafts and templates private, rejects invalid schedules and checks revisions', async () => {
        const { client, send, revoke } = setup()
        const app = Fastify()
        registerGiveawayRoutes(app, client, () => async () => {})
        const url = '/api/guilds/' + id + '/giveaways/plans'
        const post = (body: object) =>
            app.inject({
                url,
                method: 'POST',
                headers: { 'x-discord-id': id },
                payload: { ...input, ...body }
            })
        const create = mock.method(Plans, 'create', async (fields: object) => new Plans(fields))
        const remove = mock.method(Plans, 'findOneAndDelete', async () => null)
        try {
            for (const mode of ['DRAFT', 'TEMPLATE']) {
                const r = await post({ mode, hostedBy: 'other', guildId: 'other' })
                assert.equal(r.statusCode, 200, r.body)
                assert.equal(r.json().state, mode)
                assert.equal(r.json().revision, 1)
                const plan = create.mock.calls.at(-1)!.result as unknown as Promise<
                    InstanceType<typeof Plans>
                >
                assert.equal((await plan).hostedBy, id)
                assert.equal((await plan).guildId, id)
            }
            const schedule = {
                mode: 'SCHEDULED',
                channelId: id,
                publishAt: new Date(Date.now() + 60000).toISOString()
            }
            assert.equal(
                (await post({ ...schedule, publishAt: new Date(0).toISOString() })).statusCode,
                400
            )
            assert.equal((await post({ ...schedule, channelId: '' })).statusCode, 400)
            assert.equal((await post({ ...schedule, requiredRoles: [id] })).statusCode, 400)
            assert.equal((await post(schedule)).statusCode, 200)
            assert.equal(send.mock.callCount(), 0)
            assert.equal((await post({ mode: 'DELETE', id: planId, revision: 7 })).statusCode, 409)
            assert.deepEqual(remove.mock.calls[0]!.arguments[0], {
                guildId: id,
                hostedBy: id,
                _id: planId,
                revision: 7,
                state: { $ne: 'PUBLISHING' }
            })
            revoke()
            assert.equal((await post(schedule)).statusCode, 403)
        } finally {
            await app.close()
        }
    })
    function pending(sent = false) {
        let available = true
        const plan = new Plans({
            _id: planId,
            hostedBy: id,
            guildId: id,
            channelId: id,
            input,
            state: 'PUBLISHING',
            revision: 2,
            ...(sent && { sentId: id, sentAt: new Date(1000) }),
            publishAt: new Date(0)
        })
        mock.method(Plans, 'findOneAndUpdate', async (q: any, u: any) => {
            if (sent && available && q.state === 'PUBLISHING') {
                available = false
                return plan
            }
            if (q.state !== 'SCHEDULED' || !available) return null
            assert.ok(q.publishAt.$lte instanceof Date)
            assert.ok(q.guildId.$in.includes(id))
            assert.equal(u.$set.state, 'PUBLISHING')
            available = false
            return plan
        })
        const done = mock.method(Plans, 'deleteOne', async () => ({}))
        const failed = mock.method(Plans, 'updateOne', async () => ({ matchedCount: 1 }))
        return { done, failed }
    }
    it('claims a due plan once and preserves duration after downtime', async () => {
        const { client, send, save } = setup()
        const { done } = pending()
        await Promise.all([publishDue(client), publishDue(client)])
        assert.equal(send.mock.callCount(), 1)
        assert.equal(save.mock.callCount(), 1)
        const data = save.mock.calls[0]!.arguments[1]
        assert.equal(data.endAt - data.startAt, 3600000)
        assert.equal(done.mock.callCount(), 1)
    })
    it('rechecks permissions before publication', async () => {
        const { client, send, revoke } = setup()
        const { failed, done } = pending()
        mock.method(console, 'error', () => {})
        revoke()
        await publishDue(client)
        assert.equal(send.mock.callCount(), 0)
        assert.equal(done.mock.callCount(), 0)
        assert.equal((failed.mock.calls[0]!.arguments[1] as any).$set.failure, 'ACCESS')
    })
    it('does not replay an ambiguous Discord send', async () => {
        const { client, send } = setup()
        const { failed } = pending()
        mock.method(console, 'error', () => {})
        send.mock.mockImplementation(async () => {
            throw Error('timeout')
        })
        await publishDue(client)
        assert.equal(send.mock.callCount(), 1)
        assert.equal((failed.mock.calls[0]!.arguments[1] as any).$set.failure, 'UNCERTAIN')
    })

    it('restores an interrupted publication from the recorded Discord post without sending twice', async () => {
        const { client, send, save } = setup()
        const { done } = pending(true)
        await publishDue(client)
        assert.equal(send.mock.callCount(), 0)
        assert.equal(save.mock.callCount(), 1)
        assert.equal(save.mock.calls[0]!.arguments[1].startAt, 1000)
        assert.equal(done.mock.callCount(), 1)
    })

    it('scopes calendar to the owner and rejects oversized ranges', async () => {
        const { client } = setup()
        const app = Fastify()
        registerGiveawayRoutes(app, client, () => async () => {})
        const query = mock.method(Plans, 'find', () => ({
            select: () => ({ lean: async () => [{ publishAt: new Date(500) }] })
        }))
        const get = (to: number) =>
            app.inject({
                url: '/api/guilds/' + id + '/giveaways/plans?calendar=1&from=1&to=' + to,
                headers: { 'x-discord-id': id }
            })
        try {
            assert.equal((await get(40 * 86400000)).statusCode, 400)
            const result = await get(1000)
            assert.equal(result.statusCode, 200, result.body)
            assert.deepEqual(result.json().times, [new Date(500).toISOString()])
            assert.deepEqual(query.mock.calls[0]!.arguments[0], {
                guildId: id,
                hostedBy: id,
                state: 'SCHEDULED',
                publishAt: { $gte: new Date(1), $lt: new Date(1000) }
            })
        } finally {
            await app.close()
        }
    })
})
