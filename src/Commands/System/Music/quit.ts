import { authorizeMusic } from '@/Systems/Music/MusicPermissions.js'
import { PaperClient } from '@/Structures/classes/PaperClient.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import emojis from '@/libs/emoji/emoji.js'
import type { SubCommandType } from '@/typings/command.js'
import { ChatInputCommandInteraction, MessageFlags } from 'discord.js'

export default {
    subCommand: 'music.quit',
    async execute(interaction: ChatInputCommandInteraction, client: PaperClient) {
        const music = client.musicManager
        const access = await authorizeMusic(interaction, client, 'player')
        if (!access) return
        const { player } = access

        if (music && player) await music.destroyPlayer(player.guildId)

        await interaction
            .reply({
                content: '<:leave:1265560726240497684> | 成功退出語音頻道!',
                flags: MessageFlags.Ephemeral
            })
            .then(deleteMessageAfter)
    }
} as SubCommandType
