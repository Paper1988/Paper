import { scopeFor } from '@/Systems/GiveawayPermissions.js'
import { giveawayChanged } from '@/Systems/GiveawayEvents.js'
import { randomInt, randomUUID } from 'node:crypto'
import Giveaway from '@/Structures/Schemas/Giveaway.js'
export const active = {
    ended: false,
    state: { $in: ['ACTIVE' as const, null] },
    hasError: { $ne: true }
}
export type Actor = {
    guildId: string
    id: string
    manager: boolean
    channels: string[]
    revision?: number
}
export function choose(ids: string[], count: number) {
    const pool = [...new Set(ids)]
    const winners: string[] = []
    while (pool.length && winners.length < count) {
        const n = randomInt(pool.length)
        winners.push(pool[n]!)
        pool[n] = pool[pool.length - 1]!
        pool.pop()
    }
    return winners
}
export async function participate(
    guildId: string,
    messageId: string,
    id: string,
    leave: boolean,
    eligibilityVersion = 0
) {
    const changed = await Giveaway.findOneAndUpdate(
        {
            guildId,
            messageId,
            ...active,
            endAt: { $gt: new Date() },
            ...(!leave && { eligibilityVersion: eligibilityVersion || { $in: [0, null] } }),
            participants: leave ? id : { $ne: id }
        },
        leave ? { $pull: { participants: id } } : { $addToSet: { participants: id } },
        { returnDocument: 'after' }
    )
    if (changed) giveawayChanged(changed)
    return changed
}
export async function claim(messageId: string, actor?: Actor, reroll = false) {
    if (reroll && !actor) return null
    const scope = actor ? scopeFor(actor) : { endAt: { $lte: new Date() } }
    const filter = reroll
        ? {
              ended: true,
              state: { $in: ['ENDED' as const, null] },
              hasError: { $ne: true },
              'participants.0': { $exists: true }
          }
        : active
    // Freeze the participant set in the same write that elects the worker.
    return Giveaway.findOneAndUpdate(
        {
            messageId,
            ...scope,
            ...filter,
            ...(actor?.revision !== undefined
                ? { updatedAt: actor.revision ? new Date(actor.revision) : null }
                : {})
        },
        {
            $set: {
                state: 'DRAWING',
                drawId: randomUUID(),
                drawActor: actor?.id ?? 'scheduler',
                rerolling: reroll,
                attempts: 0,
                leaseUntil: new Date(Date.now() + 120000)
            }
        },
        { returnDocument: 'after' }
    )
}

// Serialize participant counters and final edits so a slow counter cannot replace a result.
const edits = new Map<string, Promise<unknown>>()
export async function editPanel<T>(id: string, work: () => Promise<T>): Promise<T> {
    const job = (edits.get(id) ?? Promise.resolve()).catch(() => {}).then(work)
    edits.set(id, job)
    try {
        return await job
    } finally {
        if (edits.get(id) === job) edits.delete(id)
    }
}
