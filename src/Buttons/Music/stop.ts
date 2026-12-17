import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import { MusicController } from '@/Systems/Music/MusicController.js'
import emojis from '@/libs/emoji/emoji.js'
import type { ButtonType } from '@/typings/component.js'
import type { ButtonInteraction, GuildMember } from 'discord.js'

export default {
    id: 'stop',
    async execute(interaction: ButtonInteraction, client: PaperClient) {
        if (!(await MusicController.validateDJRole(interaction, client))) return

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

        await MusicController.updatePlayerStatus(player, client, true)
        if (!music.isCurrent(player)) {
            return interaction.editReply({
                content: `${emojis.warning} | 播放狀態已變更，請重新操作。`
            })
        }

        await music.stop(player.guildId)

        return await interaction
            .editReply({
                content: '<:stop:1265562218498363422> | 成功停止音樂'
            })
            .then(deleteMessageAfter)
    }
} satisfies ButtonType
