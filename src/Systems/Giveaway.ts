import { paperMessage } from '@/Systems/UI/PaperMessage.js'
import { archiveFinished, event } from './GiveawayInsights.js'
import { publishDue } from './GiveawayPlanner.js'
import { giveawayChanged } from '@/Systems/GiveawayEvents.js'
import { editPanel, claim, choose, active, type Actor } from './GiveawayLifecycle.js'
import type { IGiveaway } from '../../types/giveaway.js'
import { GiveawayNotificationWorker } from './GiveawayNotificationWorker.js'
import { PaperClient } from '@/Structures/classes/PaperClient.js'
import giveawayModel from '@/Structures/Schemas/Giveaway.js'
import { scopeFor } from './GiveawayPermissions.js'
import { render, winnerPages, updatePanel } from './GiveawayPanel.js'

interface GiveawayCreationData {
    guildId: string
    planId?: string
    prize: string
    startAt: number
    endAt: number
    channelId: string
    messageId: string
    winnerCount: number
    hostedBy: string
    participants: string[]
    winners: string[]
    description?: string
    requiredRoles?: string[]
    blacklistedRoles?: string[]
    minAccountAge?: number
    minServerTime?: number
}

export class GiveawayService {
    private cleanup?: NodeJS.Timeout
    private timer?: NodeJS.Timeout
    private timers = new Map<string, NodeJS.Timeout>()
    private scanning = false
    private plans?: NodeJS.Timeout
    private publishing = false
    private async tickPlans() {
        if (this.publishing || !this.client.isReady()) return
        this.publishing = true
        try {
            await publishDue(this.client)
        } catch (err) {
            console.error('Giveaway schedule error', err)
        } finally {
            this.publishing = false
        }
    }
    private notifications: GiveawayNotificationWorker
    constructor(private client: PaperClient) {
        this.notifications = new GiveawayNotificationWorker(client)
    }
    start() {
        if (this.timer) return
        this.notifications.start()
        void this.tickPlans()
        this.plans = setInterval(() => void this.tickPlans(), 10000)
        this.plans.unref()
        void this.scan()
        this.timer = setInterval(() => void this.scan(), 30000)
        this.timer.unref()
        const cleanup = () => void this.cleanupOldGiveaways().catch(console.error)
        cleanup()
        this.cleanup = setInterval(cleanup, 86400000)
        this.cleanup.unref()
    }
    stop() {
        this.notifications.stop()
        clearInterval(this.plans)
        clearInterval(this.cleanup)
        clearInterval(this.timer)
        this.timer = undefined
        for (const timer of this.timers.values()) clearTimeout(timer)
        this.timers.clear()
    }
    async cleanupOldGiveaways() {
        const cutoff = new Date(Date.now() - 30 * 86400000)
        await archiveFinished(cutoff)
    }
    private async scan() {
        if (this.scanning) return
        this.scanning = true
        try {
            const now = Date.now()
            const due = await giveawayModel
                .find({ ...active, endAt: { $lte: new Date(now + 60000) } })
                .select('messageId endAt')
                .lean()
            for (const g of due) this.scheduleEnd(g.messageId, g.endAt.getTime() - Date.now())
            const stale = await giveawayModel
                .find({ state: 'DRAWING' as const, leaseUntil: { $lte: new Date() } })
                .select('_id')
                .limit(50)
                .lean()
            for (const g of stale) {
                const job = await giveawayModel.findOneAndUpdate(
                    { _id: g._id, state: 'DRAWING' as const, leaseUntil: { $lte: new Date() } },
                    { $set: { leaseUntil: new Date(Date.now() + 120000) } },
                    { returnDocument: 'after' }
                )
                if (job) void this.finish(job).catch(console.error)
            }
        } catch (e) {
            console.error('抽獎排程檢查失敗', e)
        } finally {
            this.scanning = false
        }
    }
    scheduleEnd(id: string, delay: number) {
        if (this.timers.has(id) || delay > 60000) return
        const timer = setTimeout(
            () => {
                this.timers.delete(id)
                void this.end(id).catch(console.error)
            },
            Math.max(0, delay)
        )
        timer.unref()
        this.timers.set(id, timer)
    }
    async saveGiveaway(messageId: string, giveawayData: GiveawayCreationData) {
        await giveawayModel.create({ ...giveawayData, startPending: true, state: 'ACTIVE' })
        giveawayChanged(giveawayData)
        this.scheduleEnd(messageId, giveawayData.endAt - Date.now())
        return true
    }
    async end(messageId: string, actor?: Actor) {
        const job = await claim(messageId, actor)
        return job ? this.finish(job) : null
    }
    async reroll(messageId: string, actor: Actor) {
        const job = await claim(messageId, actor, true)
        return job ? this.finish(job) : null
    }
    async recover(g: IGiveaway, actor: Actor, replace: boolean) {
        if (
            (replace && !actor.manager) ||
            !actor.revision ||
            !g.drawId ||
            !g.rounds?.some((round) => round.id === g.drawId)
        ) {
            return null
        }
        const job = await giveawayModel.findOneAndUpdate(
            {
                ...scopeFor(actor),
                _id: g._id,
                state: 'FAILED',
                drawId: g.drawId,
                'rounds.id': g.drawId,
                updatedAt: new Date(actor.revision)
            },
            {
                $push: event(replace ? 'republish' : 'recover', actor.id),
                $set: { state: 'DRAWING', attempts: 0, leaseUntil: new Date(Date.now() + 120000) }
            },
            { returnDocument: 'after' }
        )
        return job ? this.finish(job, replace) : null
    }
    private async finish(job: IGiveaway, replace = false): Promise<string[] | null> {
        giveawayChanged(job)
        const token = {
            _id: job._id,
            drawId: job.drawId,
            state: 'DRAWING' as const,
            leaseUntil: job.leaseUntil
        }
        try {
            let giveaway = job
            if (!job.rounds?.some((r) => r.id === job.drawId)) {
                const drawn = choose(job.participants, job.winnerCount)
                const saved = await giveawayModel.findOneAndUpdate(
                    { ...token, 'rounds.id': { $ne: job.drawId } },
                    {
                        $set: {
                            winners: drawn,
                            ended: true,
                            endedAt: job.rerolling ? (job.endedAt ?? job.endAt) : new Date()
                        },
                        $push: {
                            rounds: {
                                id: job.drawId,
                                actor: job.drawActor,
                                at: new Date(),
                                previous: job.winners,
                                winners: drawn
                            }
                        }
                    },
                    { returnDocument: 'after' }
                )
                if (!saved) return null
                giveaway = saved
            }
            const winners = giveaway.winners
            const channel = await this.client.channels.fetch(giveaway.channelId)
            if (!channel?.isTextBased()) throw new Error('找不到抽獎頻道')
            const target = giveaway.replacementId || giveaway.messageId
            const message = await editPanel(job.messageId, async () => {
                try {
                    const original = await channel.messages.fetch({ message: target, force: true })
                    await original.edit(updatePanel(giveaway, 'ENDED'))
                    return original
                } catch (error) {
                    if (
                        !replace ||
                        (error as { code?: number }).code !== 10008 ||
                        !channel.isSendable()
                    ) {
                        throw error
                    }
                    const replacement = await channel.send({
                        ...render(giveaway, 'ENDED'),
                        nonce: target,
                        enforceNonce: true
                    })
                    const saved = await giveawayModel.updateOne(token, {
                        $set: { replacementId: replacement.id }
                    })
                    if (!saved.matchedCount) throw new Error('Draw lease expired', { cause: error })
                    giveaway.replacementId = replacement.id
                    return replacement
                }
            })
            const result = await giveawayModel.updateOne(token, {
                $set: { state: 'ENDED', hasError: false, resultPending: true },
                $push: event('published', job.drawActor || 'scheduler'),
                $unset: { leaseUntil: 1, failureReason: 1, failedAt: 1 }
            })
            if (!result.modifiedCount) return null
            giveawayChanged(giveaway)
            if (giveaway.rerolling) {
                for (const page of winnerPages(winners)) {
                    await message
                        .reply(
                            paperMessage(
                                {
                                    content: page.content,
                                    allowedMentions: {
                                        parse: [],
                                        users: page.users,
                                        repliedUser: false
                                    }
                                },
                                'success'
                            )
                        )
                        .catch(console.error)
                }
            }
            return winners
        } catch (error) {
            const code = (error as { code?: number }).code
            const failed = replace || code === 10008 || (job.attempts ?? 0) >= 4
            await giveawayModel.updateOne(token, {
                $push: event(failed ? 'failed' : 'retry', 'scheduler', String(code ?? '')),
                $inc: { attempts: 1 },
                $set: {
                    state: failed ? 'FAILED' : 'DRAWING',
                    hasError: true,
                    failedAt: new Date(),
                    failureReason:
                        code === 10008
                            ? 'MISSING'
                            : code === 50013 || code === 50001
                              ? 'ACCESS'
                              : 'SYNC',
                    leaseUntil: new Date(Date.now() + 60000)
                }
            })
            giveawayChanged(job)
            throw error
        }
    }
}
declare module 'discord.js' {
    interface Client {
        giveawaysManager: GiveawayService
    }
}

export default (client: PaperClient) => {
    client.giveawaysManager = new GiveawayService(client)
}
