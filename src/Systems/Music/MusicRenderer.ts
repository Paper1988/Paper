import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import {
    MusicUtils,
    PROGRESS_BAR_LENGTH,
    VOLUME_MAX,
    VOLUME_MIN
} from '@/Systems/Music/MusicUtils.js'
import emojis from '@/libs/emoji/emoji.js'
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    VoiceChannel,
    type MessageActionRowComponentBuilder
} from 'discord.js'
import type { MusicPlayerSnapshot, MusicTrack } from './types.js'

// ==================== MusicRenderer ====================

export class MusicRenderer {
    /**
     * 生成音樂播放器的三排控制按鈕
     */
    static buildButtons(player: MusicPlayerSnapshot) {
        const createButton = (
            customId: string,
            emoji: string,
            style: ButtonStyle,
            disabled = false
        ) =>
            new ButtonBuilder()
                .setCustomId(customId)
                .setEmoji(emoji)
                .setStyle(style)
                .setDisabled(disabled)

        const row1 = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents([
            createButton(
                'autoplay',
                emojis.update,
                player.autoPlay ? ButtonStyle.Success : ButtonStyle.Secondary
            ),
            createButton(
                'previous',
                emojis.backforward,
                ButtonStyle.Secondary,
                player.previousCount === 0
            ),
            createButton(
                'togglePause',
                player.paused ? emojis.play : emojis.pause,
                player.paused ? ButtonStyle.Primary : ButtonStyle.Secondary
            ),
            createButton(
                'skip',
                emojis.frontforward,
                ButtonStyle.Secondary,
                player.autoPlay ? false : player.queue.length < 1
            ),
            createButton('shuffle', emojis.shuffle, ButtonStyle.Secondary)
        ])

        const row2 = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents([
            createButton(
                'loop',
                emojis.loop2,
                player.loop !== 'off' ? ButtonStyle.Success : ButtonStyle.Secondary
            ),
            createButton(
                'volumeDown',
                emojis.speaker_low,
                ButtonStyle.Secondary,
                player.volume <= VOLUME_MIN
            ),
            createButton('stop', emojis.stop, ButtonStyle.Danger),
            createButton(
                'volumeUp',
                emojis.speaker,
                ButtonStyle.Secondary,
                player.volume >= VOLUME_MAX
            ),
            createButton('related', emojis.add, ButtonStyle.Secondary)
        ])

        const row3 = new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents([
            createButton('queue', emojis.queue, ButtonStyle.Secondary),
            createButton('addSong', emojis.friend, ButtonStyle.Secondary),
            createButton('lyrics', emojis.list, ButtonStyle.Secondary),
            createButton('changeSource', emojis.swap, ButtonStyle.Secondary),
            createButton('playlist:save', emojis.download, ButtonStyle.Secondary)
        ])

        return [row1, row2, row3]
    }

    /**
     * 生成音樂播放器嵌入訊息的完整 payload（embed + components）
     */
    static buildPlayerStatus(
        player: MusicPlayerSnapshot,
        client: PaperClient,
        track: MusicTrack,
        completed = false
    ) {
        if (!track?.title || !player) {
            console.error('MusicRenderer: Missing required properties', {
                track: !!track,
                player: !!player
            })
            return {
                embeds: [
                    new EmbedBuilder()
                        .setColor('Red')
                        .setDescription(`${emojis.outage} | 無法獲取歌曲資訊`)
                ]
            }
        }

        const songDuration = track.duration || 0
        const currentPosition = completed ? songDuration : player.position
        const isLive = track.isStream || !songDuration

        const getProgressDisplay = () => {
            if (isLive) return completed ? '播放已結束' : '🔴 直播中'
            return `\`${MusicUtils.millisToDuration(currentPosition)}\` - \`${MusicUtils.millisToDuration(songDuration)}\``
        }

        const getRepeatModeText = () => {
            if (player.loop === 'off') return emojis.xmark
            return player.loop === 'queue' ? '整個佇列' : '單曲'
        }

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
        const barLength = track.sourceName === 'spotify' ? 21 : PROGRESS_BAR_LENGTH
        const progressBar = isLive
            ? getProgressDisplay()
            : MusicUtils.generateProgressBar(currentPosition, songDuration, barLength)

        const voiceChannel = client.channels.cache.get(player.voiceChannelId) as
            VoiceChannel | undefined

        return {
            embeds: [
                new EmbedBuilder()
                    .setColor(completed ? 0xa3a3a3 : player.paused ? 0xfaa61a : 0x57f287)
                    .setDescription(
                        `${emojis.music} | [${track.title}](${track.uri}) - \` ${MusicUtils.millisToDuration(songDuration)} \``
                    )
                    .setAuthor({
                        name:
                            client.users.cache.get(track.requesterId ?? '')?.username ?? '未知用戶',
                        iconURL:
                            client.users.cache.get(track.requesterId ?? '')?.displayAvatarURL() ??
                            undefined
                    })
                    .addFields(
                        {
                            name: '進度條',
                            value: progressBar
                        },
                        {
                            name: `${emojis.speaker}音量`,
                            value: `\`${player.volume}%\``,
                            inline: true
                        },
                        {
                            name: `${emojis.loop1}重複播放`,
                            value: getRepeatModeText(),
                            inline: true
                        },
                        {
                            name: `${emojis.update}自動播放`,
                            value: player.autoPlay ? emojis.correct : emojis.xmark,
                            inline: true
                        },
                        {
                            name: `${emojis.clock}進度`,
                            value: getProgressDisplay(),
                            inline: true
                        },
                        {
                            name: `${emojis.people}作者`,
                            value: `\`${track.author || '無'}\``,
                            inline: true
                        },
                        ...(mirroredSourceLabel
                            ? [
                                  {
                                      name: '播放來源',
                                      value: `\`${mirroredSourceLabel}\``,
                                      inline: true
                                  }
                              ]
                            : []),
                        {
                            name: `${emojis.playlist}播放清單`,
                            value: `\`${player.queue.length + 1} 首歌曲\``,
                            inline: true
                        }
                    )
                    .setImage(track.sourceName === 'youtube' ? (track.artworkUrl ?? null) : null)
                    .setThumbnail(
                        track.sourceName === 'spotify' ? (track.artworkUrl ?? null) : null
                    )
                    .setTimestamp()
                    .setFooter({
                        text: completed
                            ? '播放已結束'
                            : `在 ${voiceChannel?.name ?? '未知頻道'} 中播放`
                    })
            ],
            components: completed ? [] : MusicRenderer.buildButtons(player)
        }
    }
}

export default MusicRenderer
