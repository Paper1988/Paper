import { musicColors, volumeIcon } from '@/Systems/Music/MusicPresentation.js'
import { terminalInteractionError, legacyControls } from '@/Systems/Music/interactions/Lifecycle.js'
import {
    success,
    info,
    issue,
    problems,
    feedback,
    fromFailure,
    volumeIssue,
    sendMusicError,
    type MusicIssue
} from '@/Systems/Music/MusicFeedback.js'
import emojis from '@/libs/emoji/emoji.js'
import { MusicUtils } from '../MusicUtils.js'
import {
    ButtonStyle,
    MessageFlags,
    type ButtonInteraction,
    type ModalSubmitInteraction,
    type StringSelectMenuInteraction,
    escapeMarkdown
} from 'discord.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { lyricsService } from '@/Systems/Music/LyricsService.js'
import { MusicController } from '../MusicController.js'
import { mutate } from './Mutations.js'
import { searchChoices } from './Search.js'
import { changeVolume } from '../MusicVolume.js'
import { lookup, remember, type Choice } from './Session.js'
import { panel as renderPanel, button, menu, row, form, listView, clip } from './Views.js'
import { collection, createList, saveSong } from './Library.js'

type Input = ButtonInteraction | StringSelectMenuInteraction | ModalSubmitInteraction

// Session identity keeps unrelated guilds and replacement tracks independent.
const active = new WeakMap<object, string>()
const lastControl = new WeakMap<object, { op: string; user: string; at: number }>()
const direct = new Set([
    'pause',
    'resume',
    'toggle',
    'skip',
    'autoOn',
    'autoOff',
    'toggleAuto',
    'stayOn',
    'stayOff'
])
const main = [
    'pause',
    'resume',
    'skip',
    'shuffle',
    'history',
    'search',
    'queue',
    'lyrics',
    'loop',
    'volume',
    'more'
]
export async function execute(i: Input, c: PaperClient) {
    try {
        await route(i, c)
    } catch (error) {
        if (!terminalInteractionError(error)) await sendMusicError(i, fromFailure(error))
    }
}
async function route(i: Input, c: PaperClient) {
    const id = i.guildId,
        music = c.musicManager
    const member = i.guild?.members.cache.get(i.user.id)
    const reject = () => sendMusicError(i, problems.stale)
    if (!id || !member) return sendMusicError(i, problems.guild)
    if (!music) return sendMusicError(i, problems.unavailable)
    const [prefix, command = '', key = ''] = i.customId.split(':')
    const session = c.musicSessions.peek(id)
    const old = prefix !== 'music'
    let op = old ? (legacyControls.get(i.customId) ?? prefix!) : command
    const panel = old || main.includes(op)
    if (
        panel &&
        (!i.message ||
            !session?.controllerMessageId ||
            session.controllerMessageId !== i.message.id)
    ) {
        return reject()
    }
    const values = i.isStringSelectMenu() ? i.values : []
    if (op === 'more') op = values[0]!
    const data = lookup(i, key)
    const playback = old ? session?.playbackId?.description : (data?.playback ?? key)
    if (!playback || session?.ended || session?.playbackId?.description !== playback) {
        if (!panel && i.message?.flags?.has(MessageFlags.Ephemeral) && !i.isModalSubmit()) {
            return i.update(feedback(problems.stale))
        }
        return reject()
    }
    if (!i.isModalSubmit()) {
        if (op === 'search') {
            return i.showModal(form('find', playback, '搜尋音樂', '歌曲名稱或播放清單連結', 1000))
        }
        if (op === 'source') {
            return i.showModal(
                form('version', playback, '更換歌曲版本', 'YouTube 歌名或演唱者', 100)
            )
        }
        if (op === 'custom') {
            return i.showModal(form('level', playback, '自訂音量', '輸入 0 至 100 的整數', 3))
        }
        if (op === 'new' && data?.kind === 'save') {
            return i.showModal(form('create', key, '建立私人播放清單', '清單名稱', 32))
        }
        if (op === 'move' && data?.kind === 'queue') {
            return i.showModal(form('place', key, '移動歌曲', '輸入目標順位，第一首為 1', 6))
        }
    }
    // Acknowledge the controller without creating a private success message.
    // Errors must always use a private follow-up after deferUpdate.
    const quiet = panel && direct.has(op) && !i.isModalSubmit()
    if (quiet) await i.deferUpdate()
    else if (
        panel ||
        !i.message ||
        !i.message.flags?.has(MessageFlags.Ephemeral) ||
        (i.isModalSubmit() && ['find', 'version'].includes(op))
    ) {
        await i.deferReply({ flags: MessageFlags.Ephemeral })
    } else await i.deferUpdate()
    const show = (payload: Parameters<typeof renderPanel>[0]) => i.editReply(renderPanel(payload))
    const done = async (content: string | MusicIssue) => {
        if (quiet) {
            if (typeof content !== 'string') await sendMusicError(i, content)
            return
        }
        await i.editReply(typeof content === 'string' ? success(content) : feedback(content))
    }
    const input = i.isModalSubmit() ? i.fields.getTextInputValue('input').trim() : ''
    if (op === 'cancel') {
        lookup(i, key, true)
        return i.editReply(info('已取消。'))
    }
    if (op === 'back' || op === 'forward') {
        if (!data) return done(problems.stale)
        data.page = Math.max(0, data.page + (op === 'forward' ? 1 : -1))
        if (data.kind === 'save') return show(await collection(i.user.id, data, key))
        data.page = Math.min(
            data.page,
            (data.lyrics?.length ?? Math.ceil(data.tracks.length / 5)) - 1
        )
        return show(listView(data, key, id))
    }
    if (op === 'store' || op === 'create') {
        if (data?.kind !== 'save' || !lookup(i, key, true)) return done(problems.stale)
        return done(
            await (op === 'create'
                ? createList(i.user.id, data.tracks[0]!, input)
                : saveSong(i.user.id, data.tracks[0]!, values))
        )
    }
    const player = await music.getPlayer(id)
    if (
        !player?.currentTrack ||
        player.playbackId.description !== playback ||
        !music.isCurrent(player)
    ) {
        return done(problems.stale)
    }
    const current = player.currentTrack
    const view = (choice: Choice) => show(listView(choice, remember(i, choice), id))
    const save = async (track = current) => {
        const item: Choice = { kind: 'save', playback, page: 0, tracks: [track] }
        return show(await collection(i.user.id, item, remember(i, item)))
    }
    if (op === 'save') return save()
    if (op === 'queue' || op === 'history') {
        const tracks = op === 'queue' ? player.queue : (player.history ?? [])
        if (!tracks.length) {
            return done(issue(op === 'queue' ? '佇列目前是空的。' : '沒有上一首歌曲。', 'empty'))
        }
        return view({ kind: op, playback, tracks, page: 0, currentTitle: current.title })
    }
    if (op === 'lyrics' || op === 'retry' || op === 'lyricVersion') {
        try {
            const songs =
                data?.versions ??
                (await lyricsService.load(current, () => music.loadLyrics(id, current.encoded)))
            const song = songs[Number(values[0] ?? 0)]
            if (!music.isCurrent(player)) return done(problems.stale)
            if (song?.instrumental) return done('♫ 這首歌曲為純音樂。')
            const text = await song?.lyrics()
            if (!music.isCurrent(player)) return done(problems.stale)
            if (!text?.trim()) return done(issue('目前尚無這首歌曲的歌詞。', 'empty'))
            const lyrics = text.match(/[\s\S]{1,900}(?:\n|$)|[\s\S]{1,900}/gu)!
            return view({
                kind: 'lyrics',
                playback,
                tracks: [],
                page: 0,
                lyrics,
                versions: songs,
                source: song?.source
            })
        } catch (error) {
            const payload = feedback(
                fromFailure(error, issue('暫時無法取得歌詞，請稍後再試。', 'service'))
            )
            payload.components[0]!.addActionRowComponents(
                row(button('retry', playback, '重試')).toJSON()
            )
            return i.editReply(payload)
        }
    }
    if (op === 'loop') {
        return show({
            heading: emojis.loop2 + ' 循環模式',
            content:
                '目前設定 · **' +
                (player.loop === 'track'
                    ? '單曲循環'
                    : player.loop === 'queue'
                      ? '佇列循環'
                      : '關閉') +
                '**',
            components: [
                menu(
                    'repeat',
                    playback,
                    '循環模式',
                    ['off', 'track', 'queue'].map((value, n) => ({
                        label: ['關閉', '單曲循環', '佇列循環'][n]!,
                        value,
                        default: value === player.loop
                    }))
                )
            ]
        })
    }
    if (op === 'stop' || op === 'disconnect' || op === 'clear') {
        const token = remember(i, { kind: 'queue', tracks: player.queue, playback, page: 0 })
        const name =
            op === 'stop'
                ? '停止播放並清空佇列'
                : op === 'clear'
                  ? '清空佇列'
                  : '停止並離開語音頻道'
        return show({
            heading: emojis.warning + ' 確認操作',
            accent: musicColors.error,
            content: `確定要**${name}**嗎？\n-# 目前有 ${player.queue.length} 首待播歌曲。`,
            components: [
                row(
                    button('confirm' + op, token, name, ButtonStyle.Danger),
                    button('cancel', token, '取消')
                )
            ]
        })
    }
    if (['volume', 'minus10', 'minus5', 'mute', 'plus5', 'plus10', 'level'].includes(op)) {
        let volume = player.volume
        if (op !== 'volume') {
            const delta: Record<string, number> = { minus10: -10, minus5: -5, plus5: 5, plus10: 10 }
            if (op === 'level' && !/^\d{1,3}$/.test(input)) {
                return done(issue('請輸入 0 至 100 的整數。', 'invalid'))
            }
            const value =
                op === 'level'
                    ? Number(input)
                    : op === 'mute'
                      ? 0
                      : op === 'minus10'
                        ? 'down'
                        : op === 'plus10'
                          ? 'up'
                          : { delta: delta[op]! }
            const result = await changeVolume(c, member, value, true, player.playbackId)
            if (!result.ok) return done(volumeIssue(result))
            volume = result.volume
            MusicController.requestRefresh(result.player, c)
        }
        return show({
            heading: `${volumeIcon(volume)} 音量 · ${volume}%`,
            content: MusicUtils.generateVolumeBar(volume),
            components: [
                row(
                    ...['minus10', 'minus5', 'mute', 'plus5', 'plus10'].map((a, n) =>
                        button(a, playback, ['−10', '−5', '靜音', '＋5', '＋10'][n]!).setDisabled(
                            n <= 2 ? volume <= 0 : volume >= 100
                        )
                    )
                ),
                row(button('custom', playback, '自訂音量'))
            ]
        })
    }
    if (op === 'find' || op === 'related' || op === 'refresh' || op === 'version') {
        const item = await searchChoices(c, member, i, player, op, input, data)
        if ('message' in item) return done(item)
        return view(item)
    }
    const index = Number(values[0])
    if (op === 'pick' && data?.kind === 'queue') {
        const track = data.tracks[index]
        if (!track) return done(problems.stale)
        const token = remember(i, { ...data, selected: index })
        return show({
            heading: emojis.queue + ' 管理佇列',
            content: `**第 ${index + 1} 首 · ${escapeMarkdown(clip(track.title))}**\n-# ${escapeMarkdown(clip(track.author))} · ${MusicUtils.millisToDuration(track.duration)}`,
            components: [
                row(
                    button('first', token, '下一首播放').setDisabled(index === 0),
                    button('move', token, '移動').setDisabled(player.queue.length < 2),
                    button('remove', token, '移除', ButtonStyle.Danger),
                    button('collect', token, '收藏')
                )
            ]
        })
    }
    if (op === 'collect' && data?.kind === 'queue' && data.selected !== undefined) {
        return save(data.tracks[data.selected])
    }
    if (!session || c.musicSessions.peek(id) !== session) return done(problems.stale)
    const previous = lastControl.get(session)
    if (
        panel &&
        previous?.op === op &&
        previous.user === i.user.id &&
        i.createdTimestamp - previous.at < 650
    ) {
        if (!quiet) await done(issue('操作已完成，請稍後再試。', 'info'))
        return
    }
    if (quiet && active.get(session) === op) return
    if (active.has(session)) return done(issue('上一個操作仍在進行中，請稍後再試。'))
    active.set(session, op)
    try {
        const message = await c.musicSessions.runExclusive(id, async () => {
            if (panel && c.musicSessions.peek(id)?.controllerMessageId !== i.message?.id) {
                return problems.stale
            }
            return mutate(c, member, i, player, op, key, data, values, input)
        })
        if (typeof message === 'string') {
            if (panel) lastControl.set(session, { op, user: i.user.id, at: i.createdTimestamp })
            if (music.isCurrent(player)) MusicController.requestRefresh(player, c)
        }
        await done(message)
    } catch (error) {
        return done(fromFailure(error))
    } finally {
        active.delete(session)
    }
}
