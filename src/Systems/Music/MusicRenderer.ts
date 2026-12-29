import { musicColors } from '@/Systems/Music/MusicPresentation.js'
import emojis from '@/libs/emoji/emoji.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { MusicUtils } from './MusicUtils.js'
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    MessageFlags,
    StringSelectMenuBuilder,
    SectionBuilder,
    ThumbnailBuilder,
    escapeMarkdown,
    type VoiceChannel
} from 'discord.js'
import type { MusicPlayerSnapshot, MusicTrack } from './types.js'

// ==================== MusicRenderer ====================

export class MusicRenderer {
    static dashboard(guildId: string, target?: 'lyrics' | 'queue') {
        const base = process.env.PAPER_DASHBOARD_URL
        if (!base || !URL.canParse(base)) return
        const url = new URL(base)
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return
        const page = new URL('/dashboard/music', url.origin)
        page.searchParams.set('guildId', guildId)
        if (target) page.hash = target
        return new ButtonBuilder()
            .setStyle(ButtonStyle.Link)
            .setLabel(
                target === 'lyrics'
                    ? '開啟同步歌詞'
                    : target === 'queue'
                      ? '管理佇列'
                      : '在 Dashboard 開啟播放器'
            )
            .setURL(page.href)
    }
    static buildButtons(player: MusicPlayerSnapshot) {
        const key = player.playbackId.description
        const button = (op: string, emoji: string, disabled = false) => {
            return new ButtonBuilder()
                .setCustomId(`music:${op}:${key}`)
                .setEmoji(emoji)
                .setDisabled(disabled)
                .setStyle(
                    op === 'pause' || op === 'resume'
                        ? ButtonStyle.Primary
                        : op === 'loop' && player.loop !== 'off'
                          ? ButtonStyle.Success
                          : ButtonStyle.Secondary
                )
        }
        const main = new ActionRowBuilder<ButtonBuilder>().addComponents(
            button('shuffle', emojis.shuffle, player.queue.length < 2),
            button('history', emojis.backforward, !player.previousCount),
            button(player.paused ? 'resume' : 'pause', player.paused ? emojis.play : emojis.pause),
            button('skip', emojis.frontforward, !player.autoPlay && !player.queue.length),
            button('loop', emojis.loop2)
        )
        const tools = new ActionRowBuilder<ButtonBuilder>().addComponents(
            button('search', emojis.friend),
            button('queue', emojis.queue),
            button('lyrics', emojis.list),
            button('volume', emojis.speaker)
        )
        const more = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
            new StringSelectMenuBuilder()
                .setCustomId('music:more:' + key)
                .setPlaceholder('更多操作')
                .addOptions([
                    {
                        emoji: emojis.update,
                        label: player.autoPlay ? '關閉自動播放' : '開啟自動播放',
                        value: player.autoPlay ? 'autoOff' : 'autoOn'
                    },
                    {
                        label: player.stayConnected ? '關閉 24/7 常駐' : '開啟 24/7 常駐',
                        description: '佇列播完後留在語音頻道，不會自動加歌',
                        value: player.stayConnected ? 'stayOff' : 'stayOn'
                    },
                    { label: '推薦歌曲', value: 'related', emoji: emojis.add },
                    { label: '儲存至播放清單', value: 'save', emoji: emojis.download },
                    { label: '更換歌曲版本', value: 'source', emoji: emojis.swap },
                    { label: '停止播放並清空佇列', value: 'stop', emoji: emojis.stop },
                    { label: '中斷語音連線', value: 'disconnect', emoji: emojis.musicstop }
                ])
        )
        const rows = [main, tools, more]
        const link = MusicRenderer.dashboard(player.guildId)
        if (link) rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(link))
        return rows
    }
    static buildPlayerStatus(
        player: MusicPlayerSnapshot,
        client: PaperClient,
        track: MusicTrack,
        completed = false
    ) {
        const songDuration = track.duration || 0
        const currentPosition = completed
            ? songDuration
            : Math.max(0, Math.min(player.position, songDuration))
        const isLive = track.isStream || !songDuration
        const getProgressDisplay = () =>
            `\`${MusicUtils.millisToDuration(currentPosition)}\` - \`${MusicUtils.millisToDuration(songDuration)}\``
        const getRepeatModeText = () =>
            player.loop === 'off' ? '關閉' : player.loop === 'queue' ? '佇列' : '單曲'
        const mirroredSourceName = track.playbackSource
        const sourceLabels: Record<string, string> = {
            soundcloud: 'SoundCloud',
            youtubemusic: 'YouTube Music',
            deezer: 'Deezer',
            jiosaavn: 'JioSaavn',
            qobuz: 'Qobuz',
            gaana: 'Gaana',
            vkmusic: 'VK Music',
            yandexmusic: 'Yandex Music',
            audiomack: 'Audiomack',
            bandcamp: 'Bandcamp',
            audius: 'Audius',
            mixcloud: 'Mixcloud',
            bilibili: 'Bilibili',
            bluesky: 'Bluesky',
            nicovideo: 'Niconico'
        }
        const normalizedMirroredSource = mirroredSourceName?.toLowerCase()
        const mirroredSourceLabel =
            normalizedMirroredSource && normalizedMirroredSource !== 'youtube'
                ? sourceLabels[normalizedMirroredSource] ||
                  mirroredSourceName!.charAt(0).toUpperCase() + mirroredSourceName!.slice(1)
                : null
        const progressBar = isLive
            ? completed
                ? '直播'
                : '🔴 直播中'
            : MusicUtils.generateProgressBar(currentPosition, songDuration, 15)
        const voiceChannel = client.channels.cache.get(player.voiceChannelId) as
            VoiceChannel | undefined

        const requester = client.users.cache.get(track.requesterId ?? '')
        const state = completed ? '播放已結束' : player.paused ? '已暫停' : '正在播放'
        const title = escapeMarkdown(track.title.slice(0, 200))
        const link =
            track.uri && /^https?:\/\//i.test(track.uri) && track.uri.length < 1500
                ? `[${title}](<${track.uri}>)`
                : title
        const info = [
            `**${link}**`,
            [escapeMarkdown(track.author?.slice(0, 200) || '未知歌手'), mirroredSourceLabel]
                .filter(Boolean)
                .join('  ·  '),
            '',
            isLive ? progressBar : `${progressBar}\n${getProgressDisplay()}`
        ]
        if (!completed && player.queue[0]) {
            info.push('', `下一首  ·  ${escapeMarkdown(player.queue[0].title.slice(0, 85))}`)
        }
        const container = new ContainerBuilder().setAccentColor(
            completed
                ? musicColors.completed
                : player.paused
                  ? musicColors.warning
                  : musicColors.playing
        )
        const header = `-# ${state}  ·  ${escapeMarkdown(voiceChannel?.name ?? '語音頻道')}\n${info.join('\n')}`
        if (
            track.artworkUrl &&
            /^https?:\/\//i.test(track.artworkUrl) &&
            URL.canParse(track.artworkUrl)
        ) {
            container.addSectionComponents(
                new SectionBuilder()
                    .addTextDisplayComponents((t) => t.setContent(header))
                    .setThumbnailAccessory(new ThumbnailBuilder().setURL(track.artworkUrl))
            )
        } else container.addTextDisplayComponents((t) => t.setContent(header))
        if (!completed) {
            container.addTextDisplayComponents((t) =>
                t.setContent(
                    `音量 \`${player.volume}%\`  循環 \`${getRepeatModeText()}\`  自動播放 \`${player.autoPlay ? '開啟' : '關閉'}\`  24/7 \`${player.stayConnected ? '開啟' : '關閉'}\``
                )
            )
        }
        container.addTextDisplayComponents((t) =>
            t.setContent(
                `-# ${escapeMarkdown(requester?.username ?? '未知用戶')} 點播` +
                    (completed ? '' : `  ·  還有 ${player.queue.length} 首待播`)
            )
        )
        if (!completed) {
            container.addSeparatorComponents((s) => s)
            for (const row of MusicRenderer.buildButtons(player)) {
                container.addActionRowComponents(row.toJSON())
            }
        }
        return {
            flags: MessageFlags.IsComponentsV2 as const,
            components: [container],
            allowedMentions: { parse: [] }
        }
    }
}
export default MusicRenderer
