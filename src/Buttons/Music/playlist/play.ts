import {
    success,
    showLoading,
    deferMusic,
    issue,
    problems,
    fromFailure,
    sendMusicError
} from '@/Systems/Music/MusicFeedback.js'
import { authorizeMusic } from '@/Systems/Music/MusicPermissions.js'
import Playlist from '@/Structures/Schemas/Playlist.js'
import { PaperClient } from '@/Structures/classes/PaperClient.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import { MusicController } from '@/Systems/Music/MusicController.js'
import { MusicRepository } from '@/Systems/Music/MusicRepository.js'
import { Logger } from '@/libs/utils/logger.js'
import type { ButtonType } from '@/typings/component.js'
import {
    ChatInputCommandInteraction,
    escapeMarkdown,
    ButtonInteraction,
    GuildMember
} from 'discord.js'
import type { MusicTrack } from '@/Systems/Music/types.js'

export default {
    id: 'playlist-play',
    async execute(interaction: ButtonInteraction, client: PaperClient) {
        return playPlaylist(
            interaction,
            client,
            interaction.customId.slice('playlist-play:'.length)
        )
    }
} satisfies ButtonType
export async function playPlaylist(
    interaction: ButtonInteraction | ChatInputCommandInteraction,
    client: PaperClient,
    ref: string
) {
    try {
        await deferMusic(interaction)
        const legacy = interaction.isButton() ? ref.match(/^(\d{16,20}):(.+)$/) : null
        const member = interaction.member! as GuildMember
        const VoiceChannel = member.voice.channel!

        if (!(await MusicController.validateVoiceChannel(interaction, client, VoiceChannel))) {
            return
        }

        const playlist = await Playlist.findOne(
            legacy
                ? { userId: legacy[1], name: legacy[2] }
                : /^[a-f0-9]{24}$/i.test(ref)
                  ? { _id: ref }
                  : { userId: interaction.user.id, name: ref }
        )
        if (!playlist) {
            return await sendMusicError(interaction, problems.missing)
        }

        if (playlist.isPrivate && playlist.userId !== interaction.user.id) {
            return await sendMusicError(interaction, problems.missing)
        }

        if (playlist.songs.length === 0) {
            return await sendMusicError(interaction, issue('播放清單是空的。', 'warning'))
        }

        await showLoading(interaction, '正在載入播放清單…')
        const playlistName = escapeMarkdown(playlist.name)

        if (!client.musicManager) {
            return await sendMusicError(interaction, problems.unavailable)
        }

        const music = client.musicManager
        const settings = await MusicRepository.fetchGuildSettings(interaction.guild!.id)
        const checkVoice = () => authorizeMusic(interaction, client, 'enqueue', VoiceChannel.id)
        if (!(await checkVoice())) return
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
            return await sendMusicError(
                interaction,
                issue('無法載入播放清單中的任何歌曲，可能是歌曲連結已失效。', 'expired')
            )
        }

        if (!(await checkVoice())) return
        if (
            !(await Playlist.exists({
                _id: playlist._id,
                $or: [{ userId: interaction.user.id }, { isPrivate: false }]
            }))
        ) {
            await sendMusicError(interaction, issue('播放清單已無法使用。', 'warning'))
            return
        }
        const added = await client.musicSessions.runExclusive(interaction.guild!.id, async () => {
            if (!(await checkVoice())) return
            const player = await music.getOrCreatePlayer({
                guildId: interaction.guild!.id,
                voiceChannelId: VoiceChannel.id,
                textChannelId: interaction.channel!.id,
                volume: settings.volume,
                loop: settings.repeatMode,
                stayConnected: settings.stayConnected,
                autoPlay: settings.autoplay
            })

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

            return true
        })
        if (!added) return
        await Playlist.updateOne(
            { _id: playlist._id },
            { $inc: { plays: 1 } },
            { timestamps: false }
        )

        await interaction
            .editReply(
                success(`已將播放清單 **${playlistName}** 中的 ${tracks.length} 首歌曲加入播放佇列`)
            )
            .then(deleteMessageAfter)
    } catch (error) {
        await sendMusicError(
            interaction,
            fromFailure(error, issue('播放清單載入失敗，請稍後再試。', 'service'))
        )
    }
}
