import { paperEdit } from '@/Systems/UI/PaperMessage.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import type { ButtonType } from '@/typings/component.js'
import { ButtonInteraction } from 'discord.js'

export default {
    id: 'close-message',
    async execute(interaction: ButtonInteraction) {
        try {
            await interaction.message.delete()
        } catch {
            await interaction
                .update(paperEdit({ components: [], embeds: [], content: '訊息已關閉。' }, 'info'))
                .then(deleteMessageAfter)
        }
    }
} satisfies ButtonType
