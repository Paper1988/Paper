import { issue, problems } from '@/Systems/Music/MusicFeedback.js'
import emojis from '@/libs/emoji/emoji.js'
import Playlist from '@/Structures/Schemas/Playlist.js'
import type { Choice } from './Session.js'
import { button, row, menu, clip, pageButtons } from './Views.js'
import { escapeMarkdown } from 'discord.js'
import type { MusicTrack } from '../types.js'
function song(t: MusicTrack) {
    return {
        title: t.title,
        url: t.uri,
        duration: t.duration,
        thumbnail: t.artworkUrl,
        author: { name: t.author }
    }
}
export async function saveSong(userId: string, track: MusicTrack, ids: string[]) {
    const result = await Playlist.updateMany(
        { _id: { $in: ids }, userId, 'songs.url': { $ne: track.uri } },
        { $push: { songs: song(track) } }
    )
    return result.modifiedCount
        ? `已儲存至 ${result.modifiedCount} 個播放清單。`
        : issue('歌曲已收藏，或播放清單不存在。')
}
export async function createList(userId: string, track: MusicTrack, name: string) {
    if (!name.trim() || name.length > 32) return issue('請輸入 1 至 32 個字元。', 'invalid')
    try {
        await Playlist.create({ userId, name: name.trim(), songs: [song(track)], isPrivate: true })
        return '已建立私人播放清單並儲存歌曲。'
    } catch (e) {
        if (e && typeof e === 'object' && 'code' in e && e.code === 11000) {
            return problems.duplicate
        }
        throw e
    }
}
export async function collection(userId: string, data: Choice, key: string) {
    const track = data.tracks[0]!
    const lists = await Playlist.find({ userId }).sort({ _id: 1 }).select('name songs.url').lean()
    const count = Math.max(1, Math.ceil(lists.length / 25))
    data.page = Math.min(data.page, count - 1)
    const options = lists.slice(data.page * 25, data.page * 25 + 25).map((list) => ({
        label: clip((list.songs.some((s) => s.url === track.uri) ? '✓ ' : '') + list.name),
        value: String(list._id)
    }))
    const buttons = count > 1 ? pageButtons(key, data.page, count) : []
    buttons.push(button('new', key, '建立私人清單'))
    return {
        heading: emojis.download + ' 儲存歌曲',
        content: `**${escapeMarkdown(clip(track.title))}**\n${lists.length ? '✓ 代表已收藏，選擇後只會新增未收藏的歌曲。' : '還沒有播放清單，建立一個吧。'}`,
        components: [
            ...(options.length ? [menu('store', key, '選擇一個或多個清單', options, true)] : []),
            row(...buttons)
        ]
    }
}
