import { randomUUID } from 'node:crypto'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import Giveaway from '@/Structures/Schemas/Giveaway.js'
import Delivery from '@/Structures/Schemas/GiveawayDelivery.js'
import Preferences from '@/Structures/Schemas/GiveawayNotification.js'
import { sendGiveawayNotification, type Kind } from '@/libs/utils/sendGiveawayNotification.js'
import type { IGiveaway } from '../../types/giveaway.js'
import { active } from './GiveawayLifecycle.js'

export function reminderAt(start: number, end: number) {
    return end - Math.min(600000, Math.floor((end - start) / 4))
}
export function deliveryKey(message: string, kind: Kind, event: string, user: string) {
    return [message, kind, event, user].join(':')
}
async function enqueue(g: IGiveaway, ids: string[], kind: Kind, event: string) {
    const now = new Date()
    const expiresAt = new Date(Date.now() + 86400000)
    for (let i = 0; i < ids.length; i += 250) {
        await Delivery.bulkWrite(
            ids.slice(i, i + 250).map((userId) => ({
                updateOne: {
                    filter: { _id: deliveryKey(g.messageId, kind, event, userId) },
                    update: {
                        $setOnInsert: {
                            guildId: g.guildId,
                            messageId: g.messageId,
                            userId,
                            kind,
                            event,
                            due: now,
                            attempts: 0,
                            expiresAt
                        }
                    },
                    upsert: true
                }
            })),
            { ordered: false }
        )
    }
}

// Queue first, then acknowledge the source. Duplicate scans converge on the same delivery keys.
export async function collectNotifications(g: IGiveaway, now = Date.now()) {
    if (g.state === 'ENDED' && g.resultPending && g.drawId) {
        await enqueue(g, g.winners, 'win', g.drawId)
        const winners = new Set(g.winners)
        if (!g.rerolling) {
            await enqueue(
                g,
                g.participants.filter((id) => !winners.has(id)),
                'end',
                g.drawId
            )
        }
        await Giveaway.updateOne(
            { _id: g._id, drawId: g.drawId },
            { $unset: { resultPending: 1 } },
            { timestamps: false }
        )
        return
    }
    if (g.ended || g.hasError || (g.state && g.state !== 'ACTIVE') || g.endAt.getTime() <= now) {
        return
    }
    if (g.startPending) {
        const ids = await Preferences.distinct('userId', { guildId: g.guildId, startOptIn: true })
        await enqueue(g, ids, 'start', 'created')
        await Giveaway.updateOne(
            { _id: g._id },
            { $unset: { startPending: 1 } },
            { timestamps: false }
        )
    }
    if (!g.reminded && now >= reminderAt(g.startAt.getTime(), g.endAt.getTime())) {
        await enqueue(g, g.participants, 'reminder', String(g.endAt.getTime()))
        await Giveaway.updateOne(
            { _id: g._id, ...active, endAt: g.endAt },
            { $set: { reminded: true } },
            { timestamps: false }
        )
    }
}

export class GiveawayNotificationWorker {
    private timer?: NodeJS.Timeout
    private busy = false
    private nextScan = 0
    constructor(private client: PaperClient) {}
    start() {
        if (this.timer) return
        this.timer = setInterval(() => void this.run(), 2000)
        this.timer.unref()
        void this.run()
    }
    stop() {
        clearInterval(this.timer)
        this.timer = undefined
    }
    private async run() {
        if (this.busy || !this.client.isReady()) return
        this.busy = true
        try {
            const guilds = [...this.client.guilds.cache.keys()]
            const now = Date.now()
            if (now >= this.nextScan) {
                this.nextScan = now + 10000
                const pending = await Giveaway.find({
                    guildId: { $in: guilds },
                    $or: [
                        { state: 'ENDED', resultPending: true },
                        { ...active, startPending: true, endAt: { $gt: new Date(now) } },
                        {
                            ...active,
                            reminded: { $ne: true },
                            endAt: { $gt: new Date(now), $lte: new Date(now + 600000) },
                            $expr: {
                                $lte: [
                                    {
                                        $subtract: [
                                            '$endAt',
                                            { $divide: [{ $subtract: ['$endAt', '$startAt'] }, 4] }
                                        ]
                                    },
                                    new Date(now)
                                ]
                            }
                        }
                    ]
                }).limit(50)
                for (const g of pending) await collectNotifications(g).catch(console.error)
            }
            const due = {
                guildId: { $in: guilds },
                due: { $lte: new Date() },
                expiresAt: { $gt: new Date() }
            }
            const candidates = await Delivery.find(due)
                .sort({ due: 1 })
                .select('_id')
                .limit(24)
                .lean()
            if (!candidates.length) return
            const lease = randomUUID()
            const ids = candidates.map((d) => d._id)
            await Delivery.updateMany(
                { ...due, _id: { $in: ids } },
                { $set: { lease, due: new Date(Date.now() + 180000) }, $inc: { attempts: 1 } }
            )
            const jobs = await Delivery.find({ _id: { $in: ids }, lease }).lean()
            const [activities, settings] = await Promise.all([
                Giveaway.find({ messageId: { $in: jobs.map((j) => j.messageId) } }),
                Preferences.find({
                    guildId: { $in: jobs.map((j) => j.guildId) },
                    userId: { $in: jobs.map((j) => j.userId) }
                }).lean()
            ])
            await Promise.all(
                Array.from({ length: 4 }, async () => {
                    while (this.timer) {
                        const job = jobs.shift()
                        if (!job) return
                        const token = { _id: job._id, lease }
                        let retry = false
                        try {
                            const guild = this.client.guilds.cache.get(job.guildId)
                            const g = activities.find(
                                (entry) =>
                                    entry.messageId === job.messageId &&
                                    entry.guildId === job.guildId
                            )
                            if (guild && g) {
                                const preference = settings.find(
                                    (p) => p.userId === job.userId && p.guildId === job.guildId
                                )
                                if (
                                    (job.kind === 'start' && preference?.startOptIn) ||
                                    (job.kind === 'reminder' &&
                                        preference?.notifyReminder !== false) ||
                                    (job.kind === 'win' && preference?.notifyWin !== false) ||
                                    (job.kind === 'end' && preference?.notifyEnd !== false)
                                ) {
                                    const member = await guild.members.fetch({
                                        user: job.userId,
                                        force: true
                                    })
                                    if (this.timer) {
                                        await sendGiveawayNotification(
                                            member,
                                            g,
                                            job.kind as Kind,
                                            job.event,
                                            preference
                                        )
                                    } else return
                                }
                            }
                        } catch (error) {
                            const code = (error as { code?: number }).code
                            retry =
                                job.attempts < 3 &&
                                code !== 10007 &&
                                code !== 50007 &&
                                code !== 10013
                        }
                        await Delivery.updateOne(
                            token,
                            retry
                                ? {
                                      $set: { due: new Date(Date.now() + 15000 * job.attempts) },
                                      $unset: { lease: 1 }
                                  }
                                : { $unset: { due: 1, lease: 1 } }
                        )
                    }
                })
            )
        } catch (err) {
            console.error('Giveaway notification worker', err)
        } finally {
            this.busy = false
        }
    }
}
