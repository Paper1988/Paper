import MusicDB from '@/Structures/Schemas/MusicDB.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import { MusicController } from '@/Systems/Music/MusicController.js'
import emojis from '@/libs/emoji/emoji.js'
import type { ButtonType } from '@/typings/component.js'
import { MessageFlags, type ButtonInteraction, type GuildMember } from 'discord.js'

export default {
    id: 'autoplay',
    async execute(interaction: ButtonInteraction, client: PaperClient) {
        if (!(await MusicController.validateDJRole(interaction, client))) return

        await interaction.deferReply()
        const guild = interaction.guild!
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

        const enabled = !player.autoPlay
        await music.setAutoPlay(player.guildId, enabled)
        await MusicController.updatePlayerStatus(player, client)

        await MusicDB.findOneAndUpdate(
            { GuildID: guild.id },
            { autoplay: enabled },
            { returnDocument: 'after', upsert: true }
        )

        return await interaction
            .editReply({
                content: `<:update:1265562455828987968> | 成功切換自動播放模式: ${
                    enabled ? emojis.correct : emojis.xmark
                }`
            })
            .then(deleteMessageAfter)
    }
} satisfies ButtonType
