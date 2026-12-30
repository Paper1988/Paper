import Settings from '@/Structures/Schemas/GiveawayNotification.js'
import {
    sendGiveawayNotification,
    notificationText
} from '@/libs/utils/sendGiveawayNotification.js'
import assert from 'node:assert/strict'
import { mock } from 'node:test'
import type { GuildMember } from 'discord.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import Giveaway from '@/Structures/Schemas/Giveaway.js'
import Delivery from '@/Structures/Schemas/GiveawayDelivery.js'
import { actorFor, eligibility } from '@/Systems/GiveawayPermissions.js'
import { claim, participate } from '@/Systems/GiveawayLifecycle.js'
import {
    GiveawayNotificationWorker,
    collectNotifications,
    deliveryKey,
    reminderAt
} from '@/Systems/GiveawayNotificationWorker.js'
import { winnerPages } from '@/Systems/GiveawayPanel.js'
import { GiveawayService } from '@/Systems/Giveaway.js'

describe('Giveaway permissions, notifications and recovery', () => {
    afterEach(() => mock.restoreAll())
    const guildId = 'g'
    const member = {
        guild: {
            id: guildId,
            channels: {
                cache: new Map(
                    ['visible', 'private'].map((id) => [
                        id,
                        { permissionsFor: () => ({ has: () => id === 'visible' }) }
                    ])
                )
            }
        },
        roles: { cache: new Map([['vip', true]]) },
        user: { bot: false, createdTimestamp: 0 },
        id: 'user',
        permissions: { has: () => true },
        joinedTimestamp: 0
    } as unknown as GuildMember
    const data = {
        guildId,
        hostedBy: 'host',
        channelId: 'visible',
        messageId: 'm',
        state: 'ACTIVE',
        prize: 'VIP',
        winnerCount: 1,
        participants: [],
        startAt: new Date(0),
        endAt: new Date(60000)
    }
    it('scopes manual draws and rerolls by visible channels, including managers', async () => {
        const update = mock.method(Giveaway, 'findOneAndUpdate', async () => null)
        for (const reroll of [false, true]) {
            await claim('m', actorFor(member, guildId), reroll)
            assert.deepEqual((update.mock.calls.at(-1)!.arguments[0] as any).channelId, {
                $in: ['visible']
            })
        }
    })
    it('compares eligibility version for entry but never blocks leaving after a rules change', async () => {
        const update = mock.method(Giveaway, 'findOneAndUpdate', async () => null)
        for (const leave of [false, true]) {
            await participate('g', 'm', 'user', leave, 42)
            assert.equal(
                (update.mock.calls.at(-1)!.arguments[0] as any).eligibilityVersion,
                leave ? undefined : 42
            )
        }
    })
    it('never sends private prize details to a hidden channel member and requires affirmative opt-in', () => {
        const g = new Giveaway(data)
        assert.equal(notificationText(member, g, 'start', 'created', {}, 1), undefined)
        assert.ok(notificationText(member, g, 'start', 'created', { startOptIn: true }, 1))
        g.requiredRoles = ['missing']
        assert.equal(
            notificationText(member, g, 'start', 'created', { startOptIn: true }, 1),
            undefined
        )
        g.requiredRoles = ['vip']
        assert.deepEqual(eligibility(member, g), [])
        g.channelId = 'private'
        for (const kind of ['start', 'end', 'win', 'reminder'] as const) {
            assert.equal(
                notificationText(member, g, kind, 'created', { startOptIn: true }, 1),
                undefined
            )
        }
    })
    it('uses short reminders, ignores pauses, extensions, opt-outs and leaves', () => {
        assert.equal(reminderAt(0, 60000), 45000)
        assert.equal(reminderAt(0, 3600000), 3000000)
        const g = new Giveaway({ ...data, participants: ['user'] })
        const text = () => notificationText(member, g, 'reminder', '60000', undefined, 50000)
        assert.ok(text())
        assert.equal(
            notificationText(member, g, 'reminder', '60000', { notifyReminder: false }, 50000),
            undefined
        )
        g.state = 'PAUSED'
        assert.equal(text(), undefined)
        g.state = 'ACTIVE'
        g.endAt = new Date(120000)
        assert.equal(text(), undefined)
        g.endAt = new Date(60000)
        g.participants = []
        assert.equal(text(), undefined)
    })
    it('queues deterministic per-deadline keys and acknowledges only the active deadline', async () => {
        const g = new Giveaway({ ...data, participants: ['user'] })
        const bulk = mock.method(Delivery, 'bulkWrite', async () => ({}))
        const ack = mock.method(Giveaway, 'updateOne', async () => ({}))
        await collectNotifications(g, 44000)
        assert.equal(bulk.mock.callCount(), 0)
        await collectNotifications(g, 45000)
        await collectNotifications(g, 46000)
        for (const call of bulk.mock.calls) {
            assert.equal(
                (call.arguments[0] as any)[0].updateOne.filter._id,
                deliveryKey('m', 'reminder', '60000', 'user')
            )
        }
        assert.equal((ack.mock.calls[0]!.arguments[0] as any).endAt.getTime(), 60000)
    })
    it('keeps all 100 winner mentions intact and within message limits', () => {
        const ids = Array.from({ length: 100 }, (_, n) => String(n).padStart(20, '1'))
        const pages = winnerPages(ids)
        assert.deepEqual(
            pages.flatMap((p) => p.users),
            ids
        )
        for (const p of pages) {
            assert.ok(p.content.length <= 2000)
            for (const id of p.users) assert.ok(p.content.includes('<@' + id + '>'))
        }
    })
    it('republishes only a missing post without rerolling persisted winners', async () => {
        const g = new Giveaway({
            ...data,
            state: 'FAILED',
            ended: true,
            drawId: 'draw',
            participants: ['a', 'b'],
            winners: ['b'],
            rounds: [{ id: 'draw', winners: ['b'] }],
            updatedAt: new Date(123)
        })
        const claimMock = mock.method(Giveaway, 'findOneAndUpdate', async () => g)
        const saved = mock.method(Giveaway, 'updateOne', async () => ({
            matchedCount: 1,
            modifiedCount: 1
        }))
        const send = mock.fn(async (payload: unknown) => ({ id: 'new' }))
        const service = new GiveawayService({
            channels: {
                fetch: async () => ({
                    isTextBased: () => true,
                    isSendable: () => true,
                    messages: {
                        fetch: async () => {
                            throw { code: 10008 }
                        }
                    },
                    send
                })
            }
        } as unknown as PaperClient)
        const result = await service.recover(
            g,
            { ...actorFor(member, guildId), revision: 123 },
            true
        )
        assert.deepEqual([...(result ?? [])], ['b'])
        assert.equal(claimMock.mock.callCount(), 1)
        assert.equal((claimMock.mock.calls[0]!.arguments[0] as any)['rounds.id'], 'draw')
        assert.equal(send.mock.callCount(), 1)
        assert.match(JSON.stringify(send.mock.calls[0]!.arguments[0]), /<@b>/)
        assert.equal((saved.mock.calls[0]!.arguments[1] as any).$set.replacementId, 'new')
    })

    it('checks visibility at send time and uses stable recipient-specific nonces', async () => {
        const send = mock.fn(async (_payload: any) => {})
        const recipient = { ...member, send } as unknown as GuildMember
        const g = new Giveaway({ ...data, endAt: new Date(Date.now() + 60000) })
        await sendGiveawayNotification(recipient, g, 'start', 'created', { startOptIn: true })
        await sendGiveawayNotification(recipient, g, 'start', 'created', { startOptIn: true })
        assert.equal(send.mock.callCount(), 2)
        assert.equal(send.mock.calls[0]!.arguments[0].nonce, send.mock.calls[1]!.arguments[0].nonce)
        assert.equal(send.mock.calls[0]!.arguments[0].enforceNonce, true)
        g.channelId = 'private'
        await sendGiveawayNotification(recipient, g, 'start', 'created', { startOptIn: true })
        assert.equal(send.mock.callCount(), 2)
    })
    it('does not queue paused or cancelled activities', async () => {
        const bulk = mock.method(Delivery, 'bulkWrite', async () => ({}))
        for (const state of ['PAUSED', 'CANCELLED']) {
            await collectNotifications(
                new Giveaway({ ...data, state, participants: ['user'] }),
                50000
            )
        }
        assert.equal(bulk.mock.callCount(), 0)
    })
    it('rejects recovery without a saved round or repost permission', async () => {
        const service = new GiveawayService({} as PaperClient)
        const actor = { ...actorFor(member, guildId), revision: 123 }
        const g = new Giveaway({ ...data, state: 'FAILED', drawId: 'id' })
        assert.equal(await service.recover(g, actor, false), null)
        g.rounds = [{ id: 'id', winners: [], previous: [], at: new Date(), actor: 'host' }]
        assert.equal(await service.recover(g, { ...actor, manager: false }, true), null)
    })

    for (const transient of [false, true]) {
        it(
            transient
                ? 'reschedules temporary notification failures'
                : 'claims and completes a reminder through the Mongoose queue',
            async () => {
                const activity = new Giveaway({
                    ...data,
                    participants: ['user'],
                    startAt: new Date(Date.now() - 50000),
                    endAt: new Date(Date.now() + 10000)
                })
                let job: Record<string, any> | undefined
                mock.method(Giveaway.collection as any, 'find', () => ({
                    toArray: async () => [activity.toObject()]
                }))
                mock.method(Giveaway.collection as any, 'updateOne', async () => ({
                    modifiedCount: 1
                }))
                mock.method(Delivery.collection as any, 'bulkWrite', async (ops: any[]) => {
                    const entry = ops[0].updateOne
                    job = { ...entry.filter, ...entry.update.$setOnInsert }
                    return {}
                })
                mock.method(Delivery.collection as any, 'find', () => ({
                    toArray: async () => (job ? [job] : [])
                }))
                mock.method(
                    Delivery.collection as any,
                    'updateMany',
                    async (_q: unknown, u: any) => {
                        job!.lease = u.$set.lease
                        job!.attempts++
                        return {}
                    }
                )
                const ack = mock.method(
                    Delivery.collection as any,
                    'updateOne',
                    async (_q: any, _u: any) => ({})
                )
                mock.method(Settings.collection as any, 'find', () => ({ toArray: async () => [] }))
                const send = mock.fn(async () => {
                    if (transient) throw Error('timeout')
                })
                const guild = { members: { fetch: async () => ({ ...member, send }) } }
                const worker = new GiveawayNotificationWorker({
                    isReady: () => true,
                    guilds: { cache: new Map([['g', guild]]) }
                } as unknown as PaperClient)
                const runtime = worker as unknown as { timer: boolean; run: () => Promise<void> }
                runtime.timer = true
                await runtime.run()
                assert.equal(job?.kind, 'reminder')
                assert.equal(send.mock.callCount(), 1)
                const [token, update] = ack.mock.calls[0]!.arguments as any[]
                assert.equal(token.lease, job?.lease)
                if (transient) assert.ok(update.$set.due.getTime() > Date.now())
                else assert.equal(update.$unset.due, 1)
            }
        )
    }
})
