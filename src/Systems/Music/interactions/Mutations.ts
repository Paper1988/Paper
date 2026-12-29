import { actionNotice } from '@/Systems/Music/MusicPresentation.js'
import { issue, problems } from '@/Systems/Music/MusicFeedback.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import type { GuildMember } from 'discord.js'
import { applyAction, type Action } from '../MusicActions.js'
import { resolveMusicAccess, denial, type MusicScope } from '../MusicPermissions.js'
import { lookup, type Owner, type Choice } from './Session.js'
import type { MusicPlayerSnapshot } from '../types.js'
// Called only inside the guild queue. Re-read grants after waiting for earlier jobs.
export async function mutate(
    c: PaperClient,
    member: GuildMember,
    i: Owner,
    player: MusicPlayerSnapshot,
    op: string,
    key: string,
    data: Choice | undefined,
    values: string[],
    input: string
) {
    const id = player.guildId
    const music = c.musicManager!
    const index = Number(values[0])
    const adding =
        data &&
        (data.kind === 'search' || data.kind === 'related') &&
        (op === 'pick' || op === 'all')
    const scope: MusicScope = adding
        ? data.position === 'next'
            ? 'player'
            : 'enqueue'
        : ['pause', 'resume', 'toggle', 'skip'].includes(op) || data?.kind === 'version'
          ? 'track'
          : 'player'
    const access = await resolveMusicAccess(c, member, scope)
    const reason = denial(access, scope)
    if (reason) return issue(reason, 'permission')
    const live = access.player
    if (
        c.musicSessions.peek(id)?.ended ||
        !live?.currentTrack ||
        live.playbackId !== player.playbackId ||
        !music.isCurrent(live)
    ) {
        return problems.stale
    }
    if (data && !lookup(i, key, true)) return problems.stale
    if (adding && data) {
        const picks =
            op === 'all'
                ? data.tracks
                : values
                      .map(Number)
                      .sort((a, b) => a - b)
                      .map((n) => data.tracks[n]!)
                      .filter(Boolean)
        const tracks =
            data.kind === 'related'
                ? picks.filter((t) => !live.queue.some((q) => q.identifier === t.identifier))
                : picks
        if (!tracks.length) return issue('沒有新的歌曲可加入。')
        await music.enqueue(id, tracks, data.position === 'next')
        return `已加入 ${tracks.length} 首歌曲。`
    }
    if (data?.kind === 'version' && op === 'pick') {
        const selected = data.tracks[index]
        if (!selected || !(await music.replaceTrack(id, live.currentTrack, selected))) {
            return problems.stale
        }
        return '已切換歌曲版本。'
    }
    if (data?.kind === 'history' && op === 'pick') {
        if (!data.tracks[index] || live.history?.[index]?.encoded !== data.tracks[index]?.encoded) {
            return problems.stale
        }
        await applyAction(c, live, 'previous', index)
        return '已切換歌曲。'
    }
    if (data?.kind === 'queue') {
        if (
            data.tracks.length !== live.queue.length ||
            data.tracks.some((t, n) => t.encoded !== live.queue[n]?.encoded)
        ) {
            return problems.stale
        }
        if (data.selected !== undefined) {
            const dest = op === 'remove' ? null : op === 'first' ? 0 : Number(input) - 1
            if (
                dest !== null &&
                (!Number.isInteger(dest) || dest < 0 || dest >= live.queue.length)
            ) {
                return issue('請輸入有效順位。')
            }
            if (dest === data.selected) return issue('歌曲已在這個位置。')
            return (await music.moveQueueTrack(id, data.selected, dest, data.tracks))
                ? '已更新佇列。'
                : problems.stale
        }
    }
    const actions: Record<string, Action> = {
        pause: 'pause',
        resume: 'resume',
        toggle: live.paused ? 'resume' : 'pause',
        skip: 'skip',
        shuffle: 'shuffle',
        mix: 'shuffle',
        confirmclear: 'clear',
        confirmstop: 'stop',
        confirmdisconnect: 'disconnect',
        repeat: 'loop',
        stayOn: 'stayConnected',
        stayOff: 'stayConnected',
        autoOn: 'autoplay',
        autoOff: 'autoplay',
        toggleAuto: 'autoplay'
    }
    const action = actions[op]
    if (!action) return problems.stale
    if (action === 'shuffle' && live.queue.length < 2) return issue('佇列至少需要兩首歌曲。')
    if (action === 'skip' && !live.queue.length && !live.autoPlay) return issue('沒有下一首歌曲。')
    if ((action === 'pause' && live.paused) || (action === 'resume' && !live.paused)) {
        return '播放狀態已更新。'
    }
    await applyAction(
        c,
        live,
        action,
        action === 'loop'
            ? values[0]
            : op === 'toggleAuto'
              ? !live.autoPlay
              : op === 'autoOn' || op === 'stayOn'
    )
    return actionNotice(action, op === 'stayOn')
}
