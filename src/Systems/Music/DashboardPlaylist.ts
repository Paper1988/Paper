import Playlist from '@/Structures/Schemas/Playlist.js'
import type { MusicManager } from './MusicManager.js'
import type { MusicTrack } from './types.js'
import { MusicFailure } from './MusicOperation.js'

export async function loadOwnedPlaylist(
    music: MusicManager,
    userId: string,
    playlistId: string,
    offset: number,
    revision?: string
) {
    const list = await Playlist.findOne({ _id: playlistId, userId })
        .select('songs.url updatedAt')
        .lean()
    if (!list) throw new MusicFailure('PLAYLIST_NOT_FOUND', 404, '找不到你的播放清單。')
    if (!list.songs.length) throw new MusicFailure('EMPTY_PLAYLIST', 409, '這份播放清單沒有歌曲。')
    const version = String(list.updatedAt?.getTime() ?? 0)
    if (offset >= list.songs.length || (offset > 0 && revision !== version)) {
        throw new MusicFailure('PLAYLIST_CHANGED', 409, '清單已變更，請重新開啟清單。')
    }

    // Keep source lookups outside the guild lock. Preserve order even when a lookup fails.
    const tracks: MusicTrack[] = []
    const deadline = Date.now() + 4000
    let end = offset
    do {
        const group = list.songs.slice(end, end + 4)
        const results = await Promise.allSettled(
            group.map(async (song) => {
                if (!song.url) return
                const result = await music.search({ query: song.url, requesterId: userId })
                return result.tracks[0]
            })
        )
        for (const result of results) {
            if (result.status === 'fulfilled' && result.value) tracks.push(result.value)
        }
        end += group.length
    } while (end < list.songs.length && end - offset < 24 && Date.now() < deadline)
    return {
        tracks,
        progress: {
            revision: version,
            processed: end,
            total: list.songs.length,
            skipped: end - offset - tracks.length
        }
    }
}
