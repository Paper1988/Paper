import { randomUUID } from 'node:crypto'
import type { MusicTrack } from '../types.js'

export type Owner = { guildId: string | null; user: { id: string } }
export interface Choice {
    playback: string
    kind: 'version' | 'search' | 'related' | 'save' | 'queue' | 'lyrics' | 'history'
    tracks: MusicTrack[]
    page: number
    currentTitle?: string
    playlist?: string
    selected?: number
    position?: 'next' | 'end'
    versions?: Awaited<ReturnType<typeof import('@/libs/utils/searchLyrics.js').searchLyrics>>
    lyrics?: string[]
    source?: string
}
const choices = new Map<string, { owner: string; expires: number; data: Choice }>()
const owner = (i: Owner) => JSON.stringify([i.guildId, i.user.id])
export function remember(i: Owner, data: Choice) {
    const now = Date.now()
    for (const [id, item] of choices) {
        if (item.expires > now && choices.size < 500) break
        choices.delete(id)
    }
    const id = randomUUID().replaceAll('-', '').slice(0, 20)
    choices.set(id, { owner: owner(i), expires: now + 120000, data })
    return id
}
export function lookup(i: Owner, id: string, consume = false) {
    const entry = choices.get(id)
    if (!entry || entry.owner !== owner(i) || entry.expires <= Date.now()) return
    if (consume) choices.delete(id)
    return entry.data
}
