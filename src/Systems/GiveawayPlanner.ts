import Giveaway from '@/Structures/Schemas/Giveaway.js'
import Plans, { type Plan } from '@/Structures/Schemas/GiveawayPlan.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { publishGiveaway, validInput, writable } from './GiveawayPublish.js'
import { giveawayChanged } from './GiveawayEvents.js'

export function planChanged(plan: Plan) {
    giveawayChanged({
        guildId: plan.guildId,
        hostedBy: plan.hostedBy,
        channelId: plan.channelId,
        privatePlan: true
    })
}

export async function publishDue(client: PaperClient) {
    // An interrupted Discord send may already have reached the channel. Never replay it blindly.
    const guilds = [...client.guilds.cache.keys()]
    for (let n = 0; n < 10 && client.isReady(); n++) {
        const stale = await Plans.findOneAndUpdate(
            {
                state: 'PUBLISHING',
                guildId: { $in: guilds },
                updatedAt: { $lt: new Date(Date.now() - 300000) }
            },
            { $inc: { revision: 1 } },
            { returnDocument: 'after' }
        )
        const plan =
            stale ??
            (await Plans.findOneAndUpdate(
                { state: 'SCHEDULED', publishAt: { $lte: new Date() }, guildId: { $in: guilds } },
                { $set: { state: 'PUBLISHING' }, $inc: { revision: 1 } },
                { sort: { publishAt: 1 }, returnDocument: 'after' }
            ))
        if (!plan) return
        planChanged(plan)
        const token = { _id: plan._id, state: 'PUBLISHING' as const, revision: plan.revision }
        let failure = 'UNCERTAIN'
        try {
            const nonce = String(plan._id)
            if (await Giveaway.exists({ planId: nonce, guildId: plan.guildId })) {
                await Plans.deleteOne(token)
                planChanged(plan)
                continue
            }
            const receipt =
                plan.sentId && plan.sentAt
                    ? { id: plan.sentId, startAt: plan.sentAt.getTime() }
                    : undefined
            if (stale && !receipt) throw Error('Publication receipt unavailable')
            if (!receipt) failure = 'ACCESS'
            const guild = client.guilds.cache.get(plan.guildId)
            const member = await guild?.members.fetch({ user: plan.hostedBy, force: true })
            const channel = member && writable(member, plan.channelId)
            if (
                !member?.permissions.has('ManageGuild') ||
                !channel ||
                !validInput(plan.input, member)
            ) {
                throw Error('Invalid giveaway permissions or roles')
            }
            failure = 'UNCERTAIN'
            await publishGiveaway(
                client,
                member,
                channel,
                plan.input,
                plan.guildId,
                nonce,
                async (sentId, sentAt) => {
                    const recorded = await Plans.updateOne(token, {
                        $set: { sentId, sentAt: new Date(sentAt) }
                    })
                    if (!recorded.matchedCount) throw Error('Publication lease lost')
                },
                receipt
            )
            await Plans.deleteOne(token)
        } catch (err) {
            console.error('Scheduled giveaway failed', String(plan._id), err)
            if (await Giveaway.exists({ planId: String(plan._id), guildId: plan.guildId })) {
                await Plans.deleteOne(token)
                planChanged(plan)
                continue
            }
            await Plans.updateOne(token, {
                $set: { state: 'FAILED', failure },
                $inc: { revision: 1 }
            })
        }
        planChanged(plan)
    }
}
