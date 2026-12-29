import { paperMessage, paperEdit } from '@/Systems/UI/PaperMessage.js'
import type { PaperClient } from '@/Structures/classes/PaperClient'
import type { SubCommandType } from '@/typings/command'
import { ChatInputCommandInteraction, MessageFlags } from 'discord.js'

export default {
    subCommand: 'reload.nodes',
    async execute(interaction: ChatInputCommandInteraction, client: PaperClient) {
        if (!client.musicManager) {
            await interaction.reply(
                paperMessage(
                    {
                        content: '<:error:1265560254708711467> | 音樂節點未啟用!',
                        flags: MessageFlags.Ephemeral
                    },
                    'warning'
                )
            )
            return
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral })

        const count = await client.musicManager.reloadNodes()

        await interaction.editReply(
            paperEdit(
                {
                    content: `<:correct:1265560254708711467> | 已重新連線 ${count} 個節點!`
                },
                'success'
            )
        )
    }
} as SubCommandType
