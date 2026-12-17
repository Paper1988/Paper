import emojis from '@/libs/emoji/emoji.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import { MusicController } from '@/Systems/Music/MusicController.js'
import type { ButtonType } from '@/typings/component.js'
import { ButtonInteraction, EmbedBuilder, GuildMember } from 'discord.js'

export default {
    id: 'queue',
    async execute(interaction: ButtonInteraction, client: PaperClient) {
        await interaction.deferReply()
        const member = interaction.member! as GuildMember
        const VoiceChannel = member.voice.channel

        if (!(await MusicController.validateVoiceChannel(interaction, client, VoiceChannel))) return

        const music = client.musicManager
        const player = await music?.getPlayer(interaction.guildId!)
        if (!music || !player?.currentTrack) {
            return await interaction
                .editReply({
                    content: `${emojis.warning} | 目前沒有正在播放的音樂!`
                })
                .then(deleteMessageAfter)
        }

        const queue = player.queue

        const leftSongs = queue.length - 10

        const embed = new EmbedBuilder()
            .setColor('Purple')
            .setImage(player.currentTrack?.artworkUrl ?? null)
            .setTimestamp()

        if (player.currentTrack) {
            embed.setDescription(
                `${emojis.queue} | 播放佇列\n**現在播放:** [${player.currentTrack.title}](${player.currentTrack.uri}) | \` ${formatDuration(player.currentTrack.duration)} \``
            )
        } else {
            embed.setDescription(`${emojis.queue} | 播放佇列\n**現在播放:** 暫無歌曲`)
        }

        if (player.queue.length > 0) {
            const tracks = player.queue.map((track, index) => {
                return `**${index + 1}**. [${track.title}](${track.uri}) | \` ${formatDuration(track.duration)} \``
            })

            embed.addFields({
                name: '接下來:',
                value: tracks.slice(0, 10).join('\n')
            })

            if (player.queue.length > 10) {
                embed.addFields({
                    name: '以及...',
                    value: `\` ${leftSongs} \` 首其他歌曲在佇列中`
                })
            }
        }

        return interaction.editReply({ embeds: [embed] })
    }
} satisfies ButtonType

const formatDuration = (ms: number) => {
    const seconds = Math.floor((ms / 1000) % 60)
    const minutes = Math.floor((ms / (1000 * 60)) % 60)
    const hours = Math.floor(ms / (1000 * 60 * 60))

    return `${hours ? `${hours}:` : ''}${minutes
        .toString()
        .padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`
}
