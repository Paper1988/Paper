import { paperEdit } from '@/Systems/UI/PaperMessage.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { loadEvents } from '@/Structures/Handlers/eventHandler.js'
import type { SubCommandType } from '@/typings/command.js'
import { ChatInputCommandInteraction, MessageFlags } from 'discord.js'

export default {
    subCommand: 'reload.events',
    async execute(interaction: ChatInputCommandInteraction, client: PaperClient) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral })
        for (const [key, value] of client.events) client.removeListener(`${key}`, value)

        await loadEvents(client)

        await interaction.editReply(
            paperEdit(
                {
                    content: '<:correct:1265560254708711467> | 成功載入Events!'
                },
                'success'
            )
        )
    }
} as SubCommandType
