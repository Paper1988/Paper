import {
    success,
    info,
    loading,
    deferMusic,
    issue,
    problems,
    feedback,
    fromFailure
} from '@/Systems/Music/MusicFeedback.js'
import {
    ActionRowBuilder,
    AttachmentBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
    StringSelectMenuBuilder,
    escapeMarkdown,
    type ChatInputCommandInteraction,
    type ButtonInteraction
} from 'discord.js'
import Playlist from '@/Structures/Schemas/Playlist.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { playPlaylist } from '@/Buttons/Music/playlist/play.js'
import { changeLibrary, isListId, listName, revisionOf } from '../PlaylistLibrary.js'
import { remember } from './Session.js'
import { panel, row } from './Views.js'

const button = (id: string, label: string, style = ButtonStyle.Secondary) =>
    new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style)
const clean = (s: string) => escapeMarkdown(s.replace(/[\r\n]/g, ' ').slice(0, 100))
const missing = () => feedback(problems.missing)
function failure(e: unknown) {
    if (e && typeof e === 'object' && 'code' in e && e.code === 11000) {
        return feedback(problems.duplicate)
    }
    return feedback(fromFailure(e))
}
function pages(prefix: string, page: number, count: number, suffix = '') {
    const buttons: ButtonBuilder[] = []
    if (page > 0) buttons.push(button(prefix + (page - 1) + suffix, '上一頁'))
    if (page + 1 < count) buttons.push(button(prefix + (page + 1) + suffix, '下一頁'))
    return buttons
}
async function library(userId: string, page = 0) {
    const lists = await Playlist.find({ userId })
        .select('name isPrivate')
        .sort({ _id: 1 })
        .skip(page * 10)
        .limit(11)
        .lean()
    const controls = pages('library:mine:', page, page + (lists.length > 10 ? 2 : 1))
    return panel({
        heading: '我的播放清單',
        detail: '第 ' + (page + 1) + ' 頁',
        content:
            lists
                .slice(0, 10)
                .map((p) => clean(p.name) + ' · ' + (p.isPrivate ? '私人' : '公開'))
                .join('\n') || '使用 `/playlist create` 建立播放清單。',
        components: [
            ...(lists.length
                ? [
                      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
                          new StringSelectMenuBuilder()
                              .setCustomId('library:select')
                              .setPlaceholder('查看播放清單')
                              .addOptions(
                                  lists.slice(0, 10).map((p) => ({
                                      label: p.name.slice(0, 100),
                                      value: String(p._id)
                                  }))
                              )
                      )
                  ]
                : []),
            ...(controls.length ? [row(...controls)] : [])
        ]
    })
}
type List = InstanceType<typeof Playlist>
function details(p: List, page = 0, shared = false) {
    const id = String(p._id)
    const count = Math.max(1, Math.ceil(p.songs.length / 10))
    page = Number.isSafeInteger(page) ? Math.max(0, Math.min(page, count - 1)) : 0
    const buttons = [
        button('playlist-play:' + id, '播放', ButtonStyle.Primary).setDisabled(!p.songs.length)
    ]
    if (!p.isPrivate) buttons.push(button('playlist-import:' + id, '匯入'))
    if (shared) buttons.push(button('library:view:0:' + id, '查看歌曲'))
    else {
        buttons.push(
            ...pages('library:view:', page, count, ':' + id),
            button('library:mine:0', '我的清單')
        )
    }
    return panel({
        heading: clean(p.name),
        detail: [
            p.isPrivate ? '私人' : '公開',
            p.songs.length + ' 首',
            shared ? '分享者 <@' + p.userId + '>' : page + 1 + ' / ' + count
        ].join(' · '),
        content: shared
            ? p.description
                ? clean(p.description)
                : '點選下方按鈕查看或播放歌曲。'
            : p.songs
                  .slice(page * 10, page * 10 + 10)
                  .map((song, n) => page * 10 + n + 1 + '. ' + clean(song.title || '未知歌曲'))
                  .join('\n') || '使用 `/playlist add` 加入第一首歌。',
        components: [row(...buttons)]
    })
}
export async function viewList(userId: string, id: string, page = 0) {
    if (!isListId(id)) return missing()
    const p = await Playlist.findOne({ _id: id, $or: [{ userId }, { isPrivate: false }] })
    return p ? details(p, page) : missing()
}
// Read old owner/name links once. The returned UI uses stable IDs and V2 pagination.
export async function legacyPage(userId: string, customId: string) {
    const match = /^playlist-page:(\d{16,20}):(.+):(prev|next):([1-9]\d*)$/.exec(customId)
    if (!match || !Number.isSafeInteger(Number(match[4]))) return feedback(problems.expired)
    const [, owner, name, direction, page] = match
    const playlist = await Playlist.findOne({
        userId: owner,
        name,
        ...(userId === owner ? {} : { isPrivate: false })
    })
    if (!playlist || (playlist.isPrivate && playlist.userId !== userId)) return missing()
    return details(playlist, Number(page) - (direction === 'next' ? 0 : 2))
}
export async function libraryButton(i: ButtonInteraction) {
    const [, op, value, id] = i.customId.split(':')
    const userId = i.user.id
    if (!i.message.flags.has(MessageFlags.Ephemeral)) {
        await deferMusic(i)
    } else await i.deferUpdate()
    try {
        if (op === 'cancel') return await i.editReply(info('已取消刪除。'))
        if (op === 'delete') {
            await changeLibrary(userId, { action: 'delete', id, revision: Number(value) })
            return await i.editReply(success('已刪除播放清單。'))
        }
        return await i.editReply(
            op === 'mine'
                ? await library(userId, Number(value))
                : await viewList(userId, id!, Number(value))
        )
    } catch (e) {
        return await i.editReply(failure(e))
    }
}
async function importFile(i: ChatInputCommandInteraction) {
    const file = i.options.getAttachment('file', true)
    if (file.size > 2_000_000) return feedback(issue('請上傳 2 MB 以內的 JSON 檔案。', 'invalid'))
    const response = await fetch(file.url, { signal: AbortSignal.timeout(10000) })
    if (!response.ok) return feedback(issue('無法下載檔案。', 'service'))
    const data = await response.json().catch(() => null)
    if (
        !Array.isArray(data?.songs) ||
        !data.songs.every(
            (s: unknown) =>
                s &&
                typeof s === 'object' &&
                'title' in s &&
                typeof s.title === 'string' &&
                'url' in s &&
                typeof s.url === 'string' &&
                /^https?:\/\//i.test(s.url) &&
                URL.canParse(s.url)
        )
    ) {
        return feedback(issue('格式錯誤，請使用 /playlist export 匯出的 JSON。', 'invalid'))
    }
    const name = listName(i.options.getString('name') ?? data.name)
    const songs = data.songs.map(({ title, url }: { title: string; url: string }) => ({
        title,
        url
    }))
    await Playlist.create({
        name,
        userId: i.user.id,
        isPrivate: true,
        songs,
        description:
            typeof data.description === 'string' ? data.description.slice(0, 100) : undefined
    })
    return success('已匯入私人清單 **' + clean(name) + '** · ' + songs.length + ' 首')
}
type Op =
    | 'create'
    | 'edit'
    | 'delete'
    | 'list'
    | 'play'
    | 'add'
    | 'remove'
    | 'share'
    | 'import'
    | 'export'
export function playlistCommand(op: Op) {
    return {
        subCommand: 'playlist.' + op,
        async execute(i: ChatInputCommandInteraction, client: PaperClient) {
            const userId = i.user.id
            const ref = i.options.getString('playlist')
            if (op === 'play') return playPlaylist(i, client, ref!)
            await deferMusic(i)
            try {
                if (op === 'import') {
                    await i.editReply(loading('正在匯入播放清單…'))
                    return await i.editReply(await importFile(i))
                }
                if (op === 'create') {
                    const p = await changeLibrary(userId, {
                        action: 'create',
                        name: i.options.getString('name', true),
                        description: i.options.getString('description') ?? undefined,
                        isPrivate: i.options.getBoolean('private') ?? true
                    })
                    return await i.editReply(details(p))
                }
                if (!ref) return await i.editReply(await library(userId))
                const p = await Playlist.findOne({
                    ...(isListId(ref) ? { _id: ref } : { name: ref }),
                    ...(op === 'list' && isListId(ref)
                        ? { $or: [{ userId }, { isPrivate: false }] }
                        : { userId })
                })
                if (!p) return await i.editReply(missing())
                const id = String(p._id),
                    revision = revisionOf(p)
                if (op === 'edit') {
                    const updated = await changeLibrary(userId, {
                        action: 'update',
                        id,
                        revision,
                        name: i.options.getString('name') ?? p.name,
                        isPrivate: i.options.getBoolean('private') ?? p.isPrivate,
                        description: i.options.getString('description') ?? undefined
                    })
                    return await i.editReply(details(updated))
                }
                if (op === 'delete') {
                    return await i.editReply(
                        panel({
                            heading: '刪除「' + clean(p.name) + '」？',
                            content: '清單與其中 ' + p.songs.length + ' 首收藏將永久移除。',
                            components: [
                                row(
                                    button('library:cancel', '取消'),
                                    button(
                                        'library:delete:' + revision + ':' + id,
                                        '確認刪除',
                                        ButtonStyle.Danger
                                    )
                                )
                            ]
                        })
                    )
                }
                if (op === 'share') {
                    if (p.isPrivate) {
                        return await i.editReply(
                            feedback(
                                issue(
                                    '這是私人清單。請先用 /playlist edit 將私人設定改為否。',
                                    'permission'
                                )
                            )
                        )
                    }
                    await i.editReply(loading('正在分享…'))
                    await i.followUp(details(p, 0, true))
                    return await i.editReply(success('已分享至此頻道。'))
                }
                if (op === 'export') {
                    const data = {
                        name: p.name,
                        description: p.description,
                        songs: p.songs.map(({ title, url }) => ({ title, url }))
                    }
                    return await i.editReply({
                        files: [
                            new AttachmentBuilder(Buffer.from(JSON.stringify(data, null, 2)), {
                                name: 'playlist.json'
                            })
                        ]
                    })
                }
                if (op === 'remove') {
                    const index = i.options.getInteger('position', true) - 1
                    const song = p.songs[index]
                    if (!song) {
                        return await i.editReply(feedback(issue('歌曲位置超出範圍。', 'invalid')))
                    }
                    const result = await Playlist.updateOne(
                        { _id: p._id, userId, updatedAt: p.updatedAt ?? { $exists: false } },
                        { $set: { songs: p.songs.filter((_, n) => n !== index) } }
                    )
                    return await i.editReply(
                        result.modifiedCount
                            ? success('已移除 ' + clean(song.title || '歌曲'))
                            : feedback(issue('播放清單已變更，請重新確認歌曲位置。', 'expired'))
                    )
                }
                if (op === 'add') {
                    if (!client.musicManager) {
                        return await i.editReply(feedback(problems.unavailable))
                    }
                    const result = await client.musicManager.search({
                        query: i.options.getString('search', true),
                        requesterId: userId
                    })
                    if (result.loadType === 'error' || result.error) {
                        return await i.editReply(feedback(problems.unavailable))
                    }
                    const tracks = result.tracks.filter((t) => t.uri).slice(0, 25)
                    if (!tracks.length) return await i.editReply(feedback(problems.noResults))
                    const key = remember(i, {
                        kind: 'save',
                        playback: '',
                        tracks,
                        page: 0,
                        playlist: id
                    })
                    const menu = new StringSelectMenuBuilder()
                        .setCustomId('playlist-add:' + key)
                        .setPlaceholder('選擇歌曲')
                        .addOptions(
                            tracks.map((t, n) => ({
                                label: (t.title || '未知歌曲').slice(0, 100),
                                value: String(n),
                                description: t.author?.slice(0, 100) || undefined
                            }))
                        )
                    return await i.editReply(
                        panel({
                            heading: clean(p.name),
                            content: '請在兩分鐘內選擇歌曲。',
                            components: [
                                new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)
                            ]
                        })
                    )
                }
                return await i.editReply(details(p))
            } catch (e) {
                return await i.editReply(failure(e))
            }
        }
    }
}
