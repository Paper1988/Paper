import type { IGiveaway } from '../../types/giveaway.js'

type Change = Pick<IGiveaway, 'guildId' | 'channelId' | 'hostedBy'> & { privatePlan?: boolean }
type Listener = (change: Change) => void
const listeners = new Map<string, Set<Listener>>()

export function subscribeGiveaways(guildId: string, listener: Listener) {
    const set = listeners.get(guildId) ?? new Set<Listener>()
    set.add(listener)
    listeners.set(guildId, set)
    return () => {
        set.delete(listener)
        if (!set.size && listeners.get(guildId) === set) listeners.delete(guildId)
    }
}

// A broken stream must never turn a committed mutation into a failed operation.
export function giveawayChanged(change: Change) {
    const set = listeners.get(change.guildId)
    if (!set) return
    for (const listener of set) {
        try {
            listener(change)
        } catch (error) {
            console.error('Giveaway subscriber failed', error)
        }
    }
}
