import { PaperClient } from '@/Structures/classes/PaperClient.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import { MusicController } from '@/Systems/Music/MusicController.js'
import emojis from '@/libs/emoji/emoji.js'
import type { SubCommandType } from '@/typings/command.js'
import { ChatInputCommandInteraction, GuildMember, MessageFlags } from 'discord.js'

export default {
    subCommand: 'music.quit',
    async execute(interaction: ChatInputCommandInteraction, client: PaperClient) {
        const member = interaction.member! as GuildMember
        const VoiceChannel = member!.voice.channel

        if (!(await MusicController.validateVoiceChannel(interaction, client, VoiceChannel))) return

        const music = client.musicManager
        const player = await music?.getPlayer(interaction.guildId!)

        if (music && player) await music.destroyPlayer(player.guildId)

        await interaction
            .reply({
                content: '<:leave:1265560726240497684> | 成功退出語音頻道!',
                flags: MessageFlags.Ephemeral
            })
            .then(deleteMessageAfter)
    }
} as SubCommandType
