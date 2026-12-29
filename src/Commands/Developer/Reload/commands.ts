import { paperEdit } from '@/Systems/UI/PaperMessage.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { loadCommands } from '@/Structures/Handlers/commandHandler.js'
import type { SubCommandType } from '@/typings/command.js'
import { ChatInputCommandInteraction, MessageFlags } from 'discord.js'

export default {
    subCommand: 'reload.commands',
    async execute(interaction: ChatInputCommandInteraction, client: PaperClient) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral })
        await loadCommands(client)

        await interaction.editReply(
            paperEdit(
                {
                    content: '<:correct:1265560254708711467> | 成功載入Commands!'
                },
                'success'
            )
        )
    }
} as SubCommandType
