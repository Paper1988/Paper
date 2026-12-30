import { feedback } from '@/Systems/GiveawayPanel.js'
import type { ButtonType } from '@/typings/component.js'
import {
    ActionRowBuilder,
    ButtonInteraction,
    ChannelSelectMenuBuilder,
    ChannelType,
    MessageFlags
} from 'discord.js'

export default {
    id: 'giveaway-create',
    async execute(interaction: ButtonInteraction) {
        const row = new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(
            new ChannelSelectMenuBuilder()
                .setCustomId('giveaway-channel-select')
                .setPlaceholder('選擇發布抽獎的文字頻道')
                .setMinValues(1)
                .setMaxValues(1)
                .addChannelTypes(ChannelType.GuildText)
        )

        const card = feedback('建立抽獎', '選擇發布頻道，再填寫獎品、活動時間與參加條件。')
        card.components[0]!.addActionRowComponents(row)
        await interaction.reply({
            ...card,
            flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2
        })
    }
} satisfies ButtonType
