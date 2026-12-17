import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import { MusicController } from '@/Systems/Music/MusicController.js'
import emojis from '@/libs/emoji/emoji.js'
import type { ButtonType } from '@/typings/component.js'
import type { ButtonInteraction, GuildMember } from 'discord.js'

export default {
    id: 'togglePause',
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

        if (!player.paused) {
            await music.pause(player.guildId)
            await MusicController.updatePlayerStatus(player, client)
            return await interaction
                .editReply({
                    content: '<:pause:1265561390358331462> | 成功暫停播放歌曲'
                })
                .then(deleteMessageAfter)
        } else if (player.paused || !player.playing) {
            await music.resume(player.guildId)
            await MusicController.updatePlayerStatus(player, client)
            return await interaction
                .editReply({
                    content: '<:play:1265561505458294826> | 成功恢復播放歌曲'
                })
                .then(deleteMessageAfter)
        }
    }
} satisfies ButtonType
