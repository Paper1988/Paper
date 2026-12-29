import { confirmDraw } from '@/Systems/GiveawayConfirmation.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import type { ButtonType } from '@/typings/component.js'
import {
    ButtonInteraction,
    LabelBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle
} from 'discord.js'

export default {
    id: 'giveaway-end',
    async execute(interaction: ButtonInteraction, client: PaperClient) {
        if (interaction.customId.includes('/')) return confirmDraw(interaction, client, 'end')
        // Keep the manual fallback for old menus.

        const modal = new ModalBuilder().setCustomId('end-giveaway-modal').setTitle('結束抽獎')

        const giveawayIdInput = new TextInputBuilder()
            .setCustomId('giveawayId')
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setMaxLength(20)
            .setPlaceholder('從「進行中的活動」清單複製活動 ID')

        const label = new LabelBuilder().setTextInputComponent(giveawayIdInput).setLabel('抽獎 ID')

        modal.addLabelComponents(label)

        await interaction.showModal(modal)
    }
} satisfies ButtonType
