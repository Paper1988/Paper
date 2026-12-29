import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import type { MusicPlayerSnapshot } from './types.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'

export const musicTrace = new AsyncLocalStorage<{
    id: string
    started: number
    nodeMs: number
    finished?: boolean
    queueMs?: number
}>()
export const requestId = (id: unknown) =>
    typeof id === 'string' && /^[a-z0-9_-]{1,64}$/i.test(id) ? id : randomUUID()

export class MusicFailure extends Error {
    constructor(
        readonly code: string,
        readonly status: number,
        message: string
    ) {
        super(message)
    }
}
export const stalePlayback = () =>
    new MusicFailure('STALE_PLAYBACK', 409, '歌曲已切換，請重新操作。')
export const timedOut = () =>
    new MusicFailure('PLAYER_TIMEOUT', 504, '播放服務回應逾時，請先確認播放狀態。')
export function assertPlayback(player: MusicPlayerSnapshot, expected: unknown) {
    // Legacy clients omit the token. Never accept a mismatched token.
    if (expected !== undefined && expected !== player.playbackId.description) throw stalePlayback()
}

const pending = new WeakMap<PaperClient, Map<string, symbol>>()
export async function seekLatest(
    client: PaperClient,
    player: MusicPlayerSnapshot,
    position: number,
    authorize: () => Promise<boolean>
) {
    const { guildId } = player
    const music = client.musicManager!
    const jobs = pending.get(client) ?? new Map<string, symbol>()
    pending.set(client, jobs)
    const token = Symbol()
    jobs.set(guildId, token)
    const started = Date.now()
    try {
        return await client.musicSessions.runExclusive(guildId, async () => {
            if (jobs.get(guildId) !== token) {
                throw new MusicFailure('SEEK_SUPERSEDED', 409, '已改用較新的播放位置。')
            }
            if (!(await authorize())) return false
            if (jobs.get(guildId) !== token) {
                throw new MusicFailure('SEEK_SUPERSEDED', 409, '已改用較新的播放位置。')
            }
            if (!music.isCurrent(player)) throw stalePlayback()
            if (Date.now() - started > 4000) throw timedOut()
            await music.seek(guildId, position)
            if (!music.isCurrent(player)) throw stalePlayback()
            return true
        })
    } finally {
        if (jobs.get(guildId) === token) jobs.delete(guildId)
    }
}
