import type { RepliableInteraction } from 'discord.js'
import { problems, sendMusicError } from '../MusicFeedback.js'

// Discord may redeliver an interaction. Claim it before any asynchronous work.
const recent = new Map<string, number>()
export function claimMusicInteraction(
    i: Pick<RepliableInteraction, 'id' | 'createdTimestamp'>,
    now = Date.now()
) {
    for (const [id, expiry] of recent) {
        if (expiry > now) break
        recent.delete(id)
    }
    if (recent.has(i.id) || now - i.createdTimestamp >= 3000) return false
    recent.set(i.id, now + 15000)
    return true
}
export function terminalInteractionError(error: unknown) {
    return (
        error instanceof Object &&
        'code' in error &&
        [10062, 40060, 10015, 50027, 'InteractionAlreadyReplied'].includes(
            error.code as number | string
        )
    )
}
// Leave time for a modal or private error without acknowledging a modal trigger early.
export async function musicPreflight(i: RepliableInteraction, check: Promise<boolean>) {
    let timer: ReturnType<typeof setTimeout> | undefined
    const budget = i.deferred ? 10000 : Math.max(0, 2200 - (Date.now() - i.createdTimestamp))
    try {
        const blocked = await Promise.race([
            check,
            new Promise<null>((resolve) => {
                timer = setTimeout(() => resolve(null), budget)
            })
        ])
        if (blocked === null) await sendMusicError(i, problems.timeout)
        return blocked === false
    } finally {
        clearTimeout(timer)
    }
}

// Public controllers may outlive a bot deployment. Keep their aliases in one place.
export const legacyControls: ReadonlyMap<string, string> = new Map(
    Object.entries({
        togglePause: 'toggle',
        previous: 'history',
        volumeUp: 'plus10',
        volumeDown: 'minus10',
        addSong: 'search',
        changeSource: 'source',
        autoplay: 'toggleAuto',
        'playlist:save': 'save',
        loop: 'loop',
        lyrics: 'lyrics',
        queue: 'queue',
        related: 'related',
        shuffle: 'shuffle',
        skip: 'skip',
        stop: 'stop'
    })
)
const musicIds = new Set([
    'music',
    'library',
    'playlist',
    'playlist-play',
    'playlist-page',
    'playlist-import',
    'playlist-add',
    'playlist-delete',
    ...Array.from(legacyControls.keys(), (id) => id.split(':')[0]!)
])
export function isMusicInteraction(i: RepliableInteraction) {
    if (i.isChatInputCommand()) return i.commandName === 'music' || i.commandName === 'playlist'
    return 'customId' in i && musicIds.has(i.customId.split(':')[0]!)
}

// Untokenized prompts cannot safely identify the original playback.
export function expiredPrompt(id: string, problem = problems.expired) {
    return { id, execute: (i: RepliableInteraction) => sendMusicError(i, problem) }
}
