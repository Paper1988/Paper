import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js'
import emojis from '@/libs/emoji/emoji.js'
export function confirmationRow(
    confirmId: string,
    cancelId: string,
    label: string,
    cancel = '取消'
) {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setCustomId(confirmId)
            .setLabel(label)
            .setEmoji(emojis.correct)
            .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
            .setCustomId(cancelId)
            .setLabel(cancel)
            .setEmoji(emojis.xmark)
            .setStyle(ButtonStyle.Secondary)
    )
}
