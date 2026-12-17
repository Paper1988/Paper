import { authorizeMusic } from '@/Systems/Music/MusicPermissions.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { MusicRepository } from '@/Systems/Music/MusicRepository.js'
import emojis from '@/libs/emoji/emoji.js'
import { Logger } from '@/libs/utils/logger.js'
import type { MenuType } from '@/typings/component.js'
import { GuildMember, MessageFlags, TextChannel, type AnySelectMenuInteraction } from 'discord.js'
import type { MusicTrack } from '@/Systems/Music/types.js'

export default {
    id: 'addSong',
    async execute(interaction: AnySelectMenuInteraction, client: PaperClient) {
        const songUrl = interaction.values[0]

        if (!interaction.member || !(interaction.member instanceof GuildMember)) {
            return interaction.reply({
                content: '此命令只能在伺服器中使用！',
                flags: MessageFlags.Ephemeral
            })
        }

        if (!interaction.channel || !(interaction.channel instanceof TextChannel)) {
            return interaction.reply({
                content: '此命令只能在伺服器文字頻道中使用！',
                flags: MessageFlags.Ephemeral
            })
        }

        const VoiceChannel = interaction.member.voice.channel

        if (!VoiceChannel) {
            return interaction.reply({
                content: `${emojis.warning} | 請先加入語音頻道`,
                flags: MessageFlags.Ephemeral
            })
        }

        if (!client.musicManager) {
            return interaction.reply({
                content: `${emojis.outage} | 發生未知錯誤`,
                flags: MessageFlags.Ephemeral
            })
        }

        try {
            const db = await MusicRepository.fetchGuildSettings(interaction.guild!)
            const music = client.musicManager
            if (!(await authorizeMusic(interaction, client, 'enqueue', undefined, VoiceChannel.id)))
                return
            const player = await music.getOrCreatePlayer({
                guildId: interaction.guildId!,
                voiceChannelId: VoiceChannel.id,
                textChannelId: interaction.channel.id,
                autoPlay: db.autoplay ?? false,
                loop: db.repeatMode ?? 'off',
                volume: db.volume ?? 50
            })
            if (player.voiceChannelId !== VoiceChannel.id) {
                return interaction.reply({
                    content: '請加入機器人所在的語音頻道',
                    flags: MessageFlags.Ephemeral
                })
            }

            const result = await client.musicManager.search({
                query: songUrl!,
                requesterId: interaction.user.id
            })

            if (!result.tracks.length || !result.tracks[0]) {
                return interaction.reply({
                    content: `${emojis.warning} | 找不到相關的歌曲`,
                    flags: MessageFlags.Ephemeral
                })
            }

            const track = result.tracks[0] as MusicTrack
            if (!(await authorizeMusic(interaction, client, 'enqueue', undefined, VoiceChannel.id)))
                return
            await music.enqueue(player.guildId, [track])

            const access = await authorizeMusic(
                interaction,
                client,
                'enqueue',
                undefined,
                VoiceChannel.id
            )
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

            await interaction.reply({
                content: `**${track.title}** 已成功加入播放清單`,
                flags: MessageFlags.Ephemeral
            })
        } catch (error) {
            Logger.error('添加歌曲時發生錯誤:', error)
            await interaction.reply({
                content: `${emojis.outage} | 添加歌曲時發生錯誤`,
                flags: MessageFlags.Ephemeral
            })
        }
    }
} satisfies MenuType
