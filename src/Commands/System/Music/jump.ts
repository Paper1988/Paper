import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import { MusicController } from '@/Systems/Music/MusicController.js'
import emojis from '@/libs/emoji/emoji.js'
import { Logger } from '@/libs/utils/logger.js'
import { ChatInputCommandInteraction, GuildMember, MessageFlags } from 'discord.js'

export default {
    subCommand: 'music.jump',
    async execute(interaction: ChatInputCommandInteraction, client: PaperClient) {
        const { options } = interaction
        const member = interaction.member! as GuildMember
        const VoiceChannel = member.voice.channel!

        const position = options.getNumber('position')!

        if (!(await MusicController.validateVoiceChannel(interaction, client, VoiceChannel))) return

        const music = client.musicManager
        const player = await music?.getPlayer(interaction.guildId!)
        if (!music || !player?.currentTrack) {
            return await interaction
                .reply({
                    content: `${emojis.warning} | 目前沒有正在播放的音樂!`,
                    flags: MessageFlags.Ephemeral
                })
                .then(deleteMessageAfter)
        }

        const jump =
            position < 0
                ? music.previous(player.guildId, -position - 1)
                : music.skip(player.guildId, position - 1)
        await jump
            .then(async () => {
                return interaction
                    .reply({
                        content: `${emojis.frontforward} | 成功跳至清單位置 \`${position}\` - ${player.queue[position - 1]?.title ?? ''}`
                    })
                    .then(deleteMessageAfter)
            })
            .catch((err) => {
                Logger.error(err)
                return interaction.reply({
                    content: `${emojis.warning} | 你提供的是無效的數字(可能是該位置沒有歌曲)!`,
                    flags: MessageFlags.Ephemeral
                })
            })
    }
}
