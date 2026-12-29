import Giveaway from '@/Structures/Schemas/Giveaway.js'
import type { Actor } from './GiveawayLifecycle.js'
import { scopeFor } from './GiveawayPermissions.js'
import type { IGiveaway } from '../../types/giveaway.js'
import type { Guild } from 'discord.js'

const entries = { $size: { $ifNull: ['$participants', []] } }
const wins = { $size: { $ifNull: ['$winners', []] } }
const rounds = { $size: { $ifNull: ['$rounds', []] } }
const rerolls = { $max: [0, { $subtract: [rounds, 1] }] }
const state = { $ifNull: ['$state', { $cond: ['$ended', 'ENDED', 'ACTIVE'] }] }
const completed = { $and: [{ $eq: [state, 'ENDED'] }, { $ne: ['$hasError', true] }] }
const current = { $ne: [{ $ifNull: ['$archived', false] }, true] }
const count = (condition: object, value: object | number = 1) => ({
    $sum: { $cond: [condition, value, 0] }
})
type Totals = {
    total: number
    active: number
    participants: number
    winners: number
    paused: number
    completed: number
    allEntries: number
    allWins: number
    rerolls: number
}
export async function insights(actor: Actor) {
    const [result] = await Giveaway.aggregate<Totals>([
        { $match: scopeFor(actor) },
        {
            $group: {
                _id: null,
                total: count(current),
                active: count({
                    $and: [
                        { $eq: [state, 'ACTIVE'] },
                        { $ne: ['$hasError', true] },
                        { $ne: ['$ended', true] }
                    ]
                }),
                paused: count({ $eq: [state, 'PAUSED'] }),
                participants: count(current, entries),
                winners: count({ $and: [current, completed] }, wins),
                completed: count(completed),
                allEntries: count(completed, { $ifNull: ['$archiveEntries', entries] }),
                allWins: count(completed, { $ifNull: ['$archiveWins', wins] }),
                rerolls: count(completed, { $ifNull: ['$archiveRerolls', rerolls] })
            }
        },
        { $project: { _id: 0 } }
    ])
    return (
        result ?? {
            total: 0,
            active: 0,
            paused: 0,
            participants: 0,
            winners: 0,
            completed: 0,
            allEntries: 0,
            allWins: 0,
            rerolls: 0
        }
    )
}

// One atomic projection per finished draw. No copy/delete interval or double counting.
// Archive rows are read only by the aggregation above and contain no recipient lists.
export async function archiveFinished(cutoff: Date) {
    await Giveaway.collection.updateMany(
        {
            archived: { $ne: true },
            ended: true,
            hasError: { $ne: true },
            resultPending: { $ne: true },
            $or: [
                { state: 'ENDED', endedAt: { $lt: cutoff } },
                { state: null, endAt: { $lt: cutoff }, updatedAt: { $lt: cutoff } }
            ]
        },
        [
            {
                $project: {
                    guildId: 1,
                    channelId: 1,
                    hostedBy: 1,
                    archived: { $literal: true },
                    state: { $literal: 'ENDED' },
                    ended: { $literal: true },
                    archiveEntries: entries,
                    archiveWins: wins,
                    archiveRerolls: rerolls
                }
            }
        ]
    )
    await Giveaway.deleteMany({ state: 'CANCELLED', ended: true, endedAt: { $lt: cutoff } })
}

export function event(kind: string, actor: string, detail?: string) {
    return { timeline: { $each: [{ kind, actor, at: new Date(), detail }], $slice: -200 } }
}
export function chronology(g: IGiveaway) {
    const events = [...(g.timeline ?? [])]
    for (const [index, round] of (g.rounds ?? []).entries()) {
        events.push({
            kind: index ? 'reroll' : 'draw',
            actor: round.actor,
            at: round.at,
            detail: String(round.winners.length)
        })
    }
    events.push({
        kind: g.planId ? 'scheduled' : 'created',
        actor: g.hostedBy,
        at: g.startAt ?? g.createdAt
    })
    return events
        .filter((e) => e.at instanceof Date)
        .sort((a, b) => b.at.getTime() - a.at.getTime())
}
export function profiles(guild: Guild, ids: string[]) {
    return Object.fromEntries(
        [...new Set(ids)].map((id) => {
            const member = guild.members.cache.get(id)
            const user = member?.user ?? guild.client?.users.cache.get(id)
            return [
                id,
                {
                    name: member?.displayName ?? user?.globalName ?? user?.username ?? null,
                    avatar:
                        member?.displayAvatarURL?.({ size: 64 }) ??
                        user?.displayAvatarURL?.({ size: 64 }) ??
                        null
                }
            ]
        })
    )
}

// Resolve only IDs from an already authorized page, in one bounded gateway request.
export async function pageProfiles(guild: Guild, ids: string[]) {
    const missing = [...new Set(ids)]
        .filter((id) => /^\d{17,20}$/.test(id) && !guild.members.cache.has(id))
        .slice(0, 100)
    if (missing.length && guild.members.fetch) {
        try {
            await guild.members.fetch({ user: missing, time: 2000 })
        } catch {
            /* A departed member or a gateway outage must not hide the record. */
        }
    }
    return profiles(guild, ids)
}
