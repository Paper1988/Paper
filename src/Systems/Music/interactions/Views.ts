import { musicColors } from '@/Systems/Music/MusicPresentation.js'
import emojis from '@/libs/emoji/emoji.js'
import {
    ActionRowBuilder,
    ContainerBuilder,
    MessageFlags,
    ButtonBuilder,
    ButtonStyle,
    StringSelectMenuBuilder,
    ModalBuilder,
    LabelBuilder,
    TextInputBuilder,
    TextInputStyle,
    escapeMarkdown
} from 'discord.js'
import { MusicUtils } from '../MusicUtils.js'
import { MusicRenderer } from '../MusicRenderer.js'
import type { Choice } from './Session.js'
type Panel = {
    heading?: string
    content: string
    detail?: string
    accent?: number
    components?: (ActionRowBuilder<ButtonBuilder> | ActionRowBuilder<StringSelectMenuBuilder>)[]
}
export function panel({
    heading,
    content,
    detail,
    accent = musicColors.panel,
    components = []
}: Panel) {
    const card = new ContainerBuilder().setAccentColor(accent)
    if (heading) card.addTextDisplayComponents((t) => t.setContent('### ' + heading))
    if (detail) card.addTextDisplayComponents((t) => t.setContent('-# ' + detail))
    if (detail) card.addSeparatorComponents((s) => s)
    card.addTextDisplayComponents((t) => t.setContent(content))
    if (components.length) card.addSeparatorComponents((s) => s)
    for (const controls of components) card.addActionRowComponents(controls.toJSON())
    return {
        flags: MessageFlags.IsComponentsV2 as const,
        allowedMentions: { parse: [] },
        components: [card]
    }
}
export const button = (op: string, key: string, label: string, style = ButtonStyle.Secondary) =>
    new ButtonBuilder()
        .setCustomId('music:' + op + ':' + key)
        .setLabel(label)
        .setStyle(style)
export const row = (...buttons: ButtonBuilder[]) =>
    new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)
export const menu = (
    op: string,
    key: string,
    label: string,
    options: { label: string; value: string; description?: string }[],
    multi = false
) =>
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId('music:' + op + ':' + key)
            .setPlaceholder(label)
            .setMaxValues(multi ? options.length : 1)
            .addOptions(options)
    )
export function form(op: string, key: string, title: string, fieldLabel: string, limit: number) {
    const input = new TextInputBuilder()
        .setCustomId('input')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(limit)
    const modal = new ModalBuilder()
        .setCustomId('music:' + op + ':' + key)
        .setTitle(title)
        .addLabelComponents(new LabelBuilder().setLabel(fieldLabel).setTextInputComponent(input))
    if (op === 'find') {
        for (const [id, name, items] of [
            ['source', '搜尋來源', ['自動', 'YouTube', 'YouTube Music', 'SoundCloud']],
            ['position', '加入位置', ['佇列尾端', '下一首']]
        ] as const) {
            modal.addLabelComponents(
                new LabelBuilder().setLabel(name).setStringSelectMenuComponent(
                    new StringSelectMenuBuilder().setCustomId(id).addOptions(
                        items.map((label, i) => ({
                            label,
                            value: String(i),
                            default: i === 0
                        }))
                    )
                )
            )
        }
    }
    return modal
}
export const clip = (s: string, n = 80) =>
    Array.from(s || '未知曲目')
        .slice(0, n)
        .join('')
        .slice(0, n)
export function pageButtons(token: string, page: number, count: number) {
    return [
        new ButtonBuilder()
            .setStyle(ButtonStyle.Secondary)
            .setCustomId('music:back:' + token)
            .setEmoji(emojis.leftarrow)
            .setDisabled(page === 0),
        new ButtonBuilder()
            .setStyle(ButtonStyle.Secondary)
            .setCustomId('music:forward:' + token)
            .setEmoji(emojis.rightarrow)
            .setDisabled(page + 1 >= count)
    ]
}
export function listView(data: Choice, token: string, guildId: string) {
    const { tracks, kind, page } = data
    const size = 5,
        start = page * size
    const visible = tracks.slice(start, start + size)
    const count = data.lyrics?.length ?? Math.ceil(tracks.length / size)
    const nav = count > 1 ? pageButtons(token, page, count) : []
    if (data.lyrics) {
        const versions = data.versions ?? []
        const choices =
            versions.length > 1
                ? [
                      menu(
                          'lyricVersion',
                          token,
                          '選擇歌詞版本',
                          versions.map((song, i) => ({
                              value: String(i),
                              label: clip(song.title),
                              description: clip(song.source + ' · ' + song.artist.name)
                          }))
                      )
                  ]
                : []
        const link = MusicRenderer.dashboard(guildId, 'lyrics')
        if (link) nav.push(link)
        return {
            heading: emojis.list + ' 歌詞',
            detail: `${data.source} · 第 ${page + 1} / ${count} 頁`,
            content: data.lyrics[page] || '目前尚無歌詞。',
            components: [...choices, ...(nav.length ? [row(...nav)] : [])]
        }
    }
    const options = visible.map((t, i) => ({
        value: String(start + i),
        label: clip(t.title),
        description: clip(
            (t.author || '未知歌手') + ' · ' + MusicUtils.millisToDuration(t.duration)
        )
    }))
    const title =
        kind === 'version'
            ? '選擇歌曲版本'
            : kind === 'queue'
              ? '播放佇列'
              : kind === 'history'
                ? '播放歷史'
                : kind === 'related'
                  ? '推薦歌曲'
                  : data.playlist || '搜尋結果'
    const lines = options.map(
        (o, i) =>
            `\`${String(start + i + 1).padStart(2, '0')}\`  **${escapeMarkdown(o.label)}**\n-# ${escapeMarkdown(o.description!)}`
    )
    const detail =
        kind === 'queue' && data.currentTitle
            ? '正在播放 · ' + escapeMarkdown(clip(data.currentTitle, 48)) + '\n'
            : ''
    const duration = MusicUtils.millisToDuration(
        tracks.reduce((sum, t) => sum + (t.duration || 0), 0)
    )
    const icon =
        kind === 'queue'
            ? emojis.queue
            : kind === 'related'
              ? emojis.spark
              : kind === 'version'
                ? emojis.swap
                : kind === 'history'
                  ? emojis.clock
                  : emojis.music
    const heading = icon + ' ' + escapeMarkdown(clip(title))
    const summary = `${tracks.length} 首 · ${duration} · 第 ${page + 1} / ${count} 頁`
    const content = (detail ? emojis.play + ' ' + detail + '\n' : '') + lines.join('\n\n')
    if (kind === 'queue') {
        nav.push(
            button('mix', token, '隨機排序').setDisabled(tracks.length < 2),
            button('clear', token, '清空佇列')
        )
        const link = MusicRenderer.dashboard(guildId, 'queue')
        if (link) nav.push(link)
    }
    if (kind === 'related') nav.push(button('refresh', token, '重新推薦'))
    if (kind === 'related' || data.playlist) {
        nav.push(button('all', token, '全部加入', ButtonStyle.Primary))
    }
    return {
        heading,
        detail: summary,
        content,
        components: [
            menu(
                'pick',
                token,
                kind === 'version'
                    ? '更換播放版本'
                    : kind === 'queue'
                      ? '選擇要管理的歌曲'
                      : kind === 'history'
                        ? '選擇要播放的歌曲'
                        : '選擇歌曲加入，可多選',
                options,
                ['search', 'related'].includes(kind)
            ),
            ...(nav.length ? [row(...nav)] : [])
        ]
    }
}
