import { musicColors } from '@/Systems/Music/MusicPresentation.js'
import { ContainerBuilder, MessageFlags, type RepliableInteraction } from 'discord.js'
import emojis from '@/libs/emoji/emoji.js'
import { Logger } from '@/libs/utils/logger.js'
import { MusicFailure } from './MusicOperation.js'

const styles = {
    success: [emojis.correct, musicColors.success],
    info: [emojis.music, musicColors.info],
    loading: [emojis.discord_loading, musicColors.loading],
    warning: [emojis.warning, musicColors.warning],
    permission: [emojis.xmark, musicColors.warning],
    invalid: [emojis.warning, musicColors.warning],
    empty: [emojis.music, musicColors.info],
    expired: [emojis.clock, musicColors.warning],
    service: [emojis.outage, musicColors.error]
} as const
type Kind = keyof typeof styles
export const issue = (message: string, kind: Kind = 'warning') => ({ message, kind })
export type MusicIssue = ReturnType<typeof issue>
export const problems = {
    expiredDelete: issue('舊確認已失效，請重新使用 /playlist delete。', 'expired'),
    guild: issue('請在伺服器內使用此功能。'),
    idle: issue('目前沒有播放中的歌曲。請使用 `/music play` 開始播放。'),
    stale: issue('操作已過期或播放狀態已變更，請從最新面板重新操作。', 'expired'),
    expired: issue('這個選單已過期，請從最新播放面板重新操作。', 'expired'),
    time: issue('時間格式不正確，請輸入秒數或使用 `01:30` 格式。', 'invalid'),
    missing: issue('找不到播放清單，或你沒有存取權限。', 'permission'),
    duplicate: issue('已有同名的播放清單，請使用其他名稱。', 'invalid'),
    noResults: issue('找不到符合的歌曲，請換個關鍵字再試。', 'empty'),
    unavailable: issue('音樂服務暫時無法使用，請稍後再試。', 'service'),
    timeout: issue('播放服務回應逾時，請先確認播放狀態。', 'service'),
    failed: issue('操作失敗，請稍後再試。', 'service')
}

// Only known codes have public copy. Never interpolate an exception into Discord.
const known = new Map<string, MusicIssue>([
    ['STALE_PLAYBACK', problems.stale],
    ['PLAYER_TIMEOUT', problems.timeout],
    ['PLAYER_REJECTED', problems.unavailable],
    ['SEEK_UNSUPPORTED', issue('這首歌曲不支援指定的播放位置。', 'invalid')],
    ['SEEK_SUPERSEDED', issue('已改用較新的播放位置。', 'expired')],
    ['SEEK_UNCONFIRMED', issue('無法確認播放位置，請先查看播放面板。', 'service')],
    ['SEEK_REJECTED', issue('無法跳至指定位置，請確認播放時間。', 'invalid')],
    ['INVALID_NAME', issue('播放清單名稱必須為 1 至 32 個字元。', 'invalid')],
    ['INVALID_PLAYLIST', issue('播放清單參數無效。', 'invalid')],
    ['INVALID_PRIVACY', issue('請指定播放清單的公開設定。', 'invalid')],
    ['DUPLICATE_PLAYLIST', problems.duplicate],
    ['PLAYLIST_NOT_FOUND', problems.missing],
    ['EMPTY_PLAYLIST', issue('播放清單裡沒有歌曲。', 'empty')],
    ['PLAYLIST_CHANGED', issue('播放清單已變更，請重新開啟。', 'expired')]
])

export function fromFailure(error: unknown, fallback = problems.failed) {
    if (error instanceof MusicFailure && known.has(error.code)) return known.get(error.code)!
    if (error instanceof Error && error.name === 'TimeoutError') return problems.timeout
    Logger.error('[Music] 操作失敗', error)
    return fallback
}

export function volumeIssue(result: { status: number; message: string }) {
    switch (result.status) {
        case 400:
            return problems.idle
        case 403:
            return issue(result.message, 'permission')
        case 409:
            return result.message === '音量已達可調整的界限。'
                ? issue(result.message)
                : problems.stale
        case 504:
            return problems.timeout
        default:
            return problems.unavailable
    }
}

export function feedback({ kind, message }: MusicIssue, customIcon?: string) {
    const [icon, accent] = styles[kind]
    const card = new ContainerBuilder()
        .setAccentColor(accent)
        .addTextDisplayComponents((t) => t.setContent((customIcon ?? icon) + ' | ' + message))
    return {
        flags: MessageFlags.IsComponentsV2 as const,
        allowedMentions: { parse: [] },
        components: [card]
    }
}

export const success = (message: string, icon?: string) => feedback(issue(message, 'success'), icon)
export const info = (message: string) => feedback(issue(message, 'info'))
export const loading = (message: string) => feedback(issue(message, 'loading'))

export async function deferMusic(i: RepliableInteraction) {
    if (!i.deferred && !i.replied) await i.deferReply({ flags: MessageFlags.Ephemeral })
}
const pending = new WeakSet<RepliableInteraction>()
export async function showLoading(i: RepliableInteraction, message: string) {
    await i.editReply(loading(message))
    pending.add(i)
}
const reported = new WeakSet<RepliableInteraction>()
export async function sendMusicError(i: RepliableInteraction, problem: MusicIssue) {
    if (
        reported.has(i) ||
        Date.now() - i.createdTimestamp >= (i.deferred || i.replied ? 900000 : 3000)
    ) {
        return
    }
    reported.add(i)
    const payload = feedback(problem)
    const privateReply = {
        ...payload,
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral] as const
    }
    if (!i.deferred && !i.replied) {
        await i.reply(privateReply)
        return
    }
    // deferUpdate can refer to the public controller. Only edit a private original.
    if (i.ephemeral === true && (!i.replied || pending.delete(i))) await i.editReply(payload)
    else await i.followUp(privateReply)
}
