import { issue, problems, type MusicIssue } from '@/Systems/Music/MusicFeedback.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import type {
    GuildMember,
    ModalSubmitInteraction,
    ButtonInteraction,
    StringSelectMenuInteraction
} from 'discord.js'
import type { MusicPlayerSnapshot } from '../types.js'
import type { Choice } from './Session.js'
import { denial, resolveMusicAccess } from '../MusicPermissions.js'

export async function searchChoices(
    c: PaperClient,
    member: GuildMember,
    i: ModalSubmitInteraction | ButtonInteraction | StringSelectMenuInteraction,
    player: MusicPlayerSnapshot,
    op: string,
    input: string,
    data?: Choice
): Promise<MusicIssue | Choice> {
    const music = c.musicManager!
    const current = player.currentTrack!
    const playback = player.playbackId.description!
    const related = op === 'related' || op === 'refresh'
    const version = op === 'version'
    if (!related && !input) return issue('請輸入搜尋內容。', 'invalid')
    if (version && /^https?:/i.test(input)) return issue('請輸入歌名或演唱者。', 'invalid')
    const scope = version ? 'track' : 'enqueue'
    if (!related) {
        const reason = denial(await resolveMusicAccess(c, member, scope), scope)
        if (reason) return issue(reason, 'permission')
    }
    const source =
        i.isModalSubmit() && op === 'find' ? Number(i.fields.getStringSelectValues('source')[0]) : 0
    const next =
        i.isModalSubmit() && op === 'find' && i.fields.getStringSelectValues('position')[0] === '1'
    if (related) {
        const tracks = await recommendations(c, player, i.user.id, data?.tracks)
        if (!music.isCurrent(player)) return problems.stale
        return tracks.length
            ? { kind: 'related', tracks, playback, page: 0 }
            : issue('目前沒有更多推薦歌曲。', 'empty')
    }
    const query = version
        ? 'ytsearch:' + input
        : /^https?:\/\//i.test(input)
          ? input
          : (['', 'ytsearch:', 'ytmsearch:', 'scsearch:'][source] ?? '') + input
    const result = await music.search({ query, requesterId: i.user.id })
    if (!music.isCurrent(player)) return problems.stale
    if (result.loadType === 'error') return problems.unavailable
    const seen = new Set(
        version
            ? [current, ...player.queue, ...(player.history ?? []), ...(data?.tracks ?? [])].map(
                  (t) => t.identifier
              )
            : []
    )
    const tracks = result.tracks
        .filter((t) => {
            if (!t.encoded || (version && t.sourceName !== 'youtube')) return false
            if (!version) return true
            if (seen.has(t.identifier)) return false
            seen.add(t.identifier)
            return true
        })
        .slice(0, result.loadType === 'playlist' ? result.tracks.length : 25)
    if (!tracks.length) return problems.noResults
    const item: Choice = {
        kind: version ? 'version' : 'search',
        tracks,
        playback,
        page: 0,
        position: next ? 'next' : 'end',
        playlist: result.loadType === 'playlist' ? result.playlistName || '播放清單' : undefined
    }

    return item
}

export async function recommendations(
    c: PaperClient,
    player: MusicPlayerSnapshot,
    userId: string,
    previous: MusicPlayerSnapshot['queue'] = []
) {
    const track = player.currentTrack!
    const result = await c.musicManager!.search({
        query: `similar to ${track.author} ${track.title}`,
        requesterId: userId
    })
    if (result.loadType === 'error') throw new Error('Recommendation search failed')
    const seen = new Set(
        [track, ...player.queue, ...(player.history ?? []), ...previous].map((t) => t.identifier)
    )
    return result.tracks
        .filter((t) => {
            if (!t.encoded || !t.uri || seen.has(t.identifier)) return false
            seen.add(t.identifier)
            return true
        })
        .slice(0, 5)
}
