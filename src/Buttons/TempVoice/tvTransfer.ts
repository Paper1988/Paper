import { paperMessage } from '@/Systems/UI/PaperMessage.js'
import { getManagedChannel } from '@/Systems/TempVoice.js'
import type { ButtonType } from '@/typings/component.js'
import {
    ActionRowBuilder,
    ButtonInteraction,
    MessageFlags,
    UserSelectMenuBuilder
} from 'discord.js'

export default {
    id: 'tvTransfer',
    async execute(interaction: ButtonInteraction) {
        const managed = await getManagedChannel(interaction)
        if (!managed) return

        const select = new UserSelectMenuBuilder()
            .setCustomId('tvTransfer')
            .setPlaceholder('選擇要轉移的成員')
            .setMaxValues(1)

        await interaction.reply(
            paperMessage(
                {
                    content: '請選擇要接手頻道的成員。',
                    components: [
                        new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(select)
                    ],
                    flags: MessageFlags.Ephemeral
                },
                'confirmation'
            )
        )
    }
} satisfies ButtonType
