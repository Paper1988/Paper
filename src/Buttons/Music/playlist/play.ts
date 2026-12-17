import { authorizeMusic } from '@/Systems/Music/MusicPermissions.js'
import Playlist from '@/Structures/Schemas/Playlist.js'
import { PaperClient } from '@/Structures/classes/PaperClient.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import { MusicController } from '@/Systems/Music/MusicController.js'
import { MusicRepository } from '@/Systems/Music/MusicRepository.js'
import emojis from '@/libs/emoji/emoji.js'
import { Logger } from '@/libs/utils/logger.js'
import type { ButtonType } from '@/typings/component.js'
import { ButtonInteraction, GuildMember, MessageFlags } from 'discord.js'
import type { MusicTrack } from '@/Systems/Music/types.js'

export default {
    id: 'playlist-play',
    async execute(interaction: ButtonInteraction, client: PaperClient) {
        /* return await interaction
            .reply({
                content: `${emojis.outage} | 音樂指令目前修復中！\n-# 造成不便，敬請見諒`
            })
            .then(deleteMessageAfter) */
        try {
            const [_, userId, playlistName] = interaction.customId.split(':')
            const member = interaction.member! as GuildMember
            const VoiceChannel = member.voice.channel!

            if (!(await MusicController.validateVoiceChannel(interaction, client, VoiceChannel))) {
                return
            }

            const playlist = await Playlist.findOne({
                userId: userId,
                name: playlistName
            })

            if (!playlist) {
                return await interaction
                    .reply({
                        content: `${emojis.warning} | 找不到指定的播放清單`,
                        flags: MessageFlags.Ephemeral
                    })
                    .then(deleteMessageAfter)
            }

            if (playlist.isPrivate && playlist.userId !== interaction.user.id) {
                return await interaction
                    .reply({
                        content: `${emojis.warning} | 這是私人播放清單`,
                        flags: MessageFlags.Ephemeral
                    })
                    .then(deleteMessageAfter)
            }

            if (playlist.songs.length === 0) {
                return await interaction
                    .reply({
                        content: `${emojis.warning} | 播放清單是空的`,
                        flags: MessageFlags.Ephemeral
                    })
                    .then(deleteMessageAfter)
            }

            await interaction.reply({
                content: `${emojis.discord_loading} | 正在載入播放清單 **${playlistName}** 中的 ${playlist.songs.length} 首歌曲...`
            })

            if (!client.musicManager) {
                return await interaction
                    .editReply({
                        content: `${emojis.outage} | 音樂系統未初始化，無法播放音樂`
                    })
                    .then(deleteMessageAfter)
            }

            const music = client.musicManager
            const settings = await MusicRepository.fetchGuildSettings(interaction.guild!.id)
            const checkVoice = () =>
                authorizeMusic(interaction, client, 'enqueue', undefined, VoiceChannel.id)
            if (!(await checkVoice())) return
            const player = await music.getOrCreatePlayer({
                guildId: interaction.guild!.id,
                voiceChannelId: VoiceChannel.id,
                textChannelId: interaction.channel!.id,
                volume: settings.volume,
                loop: settings.repeatMode,
                autoPlay: settings.autoplay
            })

            const tracks: MusicTrack[] = []
            const songUrls = playlist.songs.filter((song) => song.url).map((song) => song.url!)

            for (const url of songUrls) {
                try {
                    const result = await client.musicManager.search({
                        query: url,
                        requesterId: interaction.user.id
                    })

                    if (result.tracks.length > 0 && result.tracks[0]) {
                        tracks.push(result.tracks[0])
                    }
                } catch (error) {
                    Logger.error(`載入歌曲時發生錯誤 (${url}):`, error)
                }
            }

            if (tracks.length === 0) {
                return await interaction
                    .editReply({
                        content: `${emojis.warning} | 無法載入播放清單中的任何歌曲，可能是歌曲連結已失效`
                    })
                    .then(deleteMessageAfter)
            }

            if (!(await checkVoice())) return
            await music.enqueue(player.guildId, tracks)

            const access = await checkVoice()
            if (!access) return
            const latest = access.player
            if (
                latest &&
                latest.playerId === player.playerId &&
                !latest.currentTrack &&
                !latest.playing &&
                !latest.paused
            ) {
                await music.play(player.guildId)
            }

            playlist.plays++
            await playlist.save()

            await interaction
                .editReply({
                    content: `${emojis.correct} | 已將播放清單 **${playlistName}** 中的 ${tracks.length} 首歌曲加入播放佇列`
                })
                .then(deleteMessageAfter)
        } catch (error: any) {
            Logger.error('播放播放清單時發生錯誤:', error)
            await interaction
                .editReply({
                    content: `${emojis.outage} | 播放播放清單時發生錯誤: ${error instanceof Error ? error.message : '未知錯誤'}`
                })
                .then(deleteMessageAfter)
        }
    }
} satisfies ButtonType
