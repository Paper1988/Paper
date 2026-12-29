import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js'
import emojis from '@/libs/emoji/emoji.js'
export function pagination(
    page: number,
    count: number,
    id: (n: number) => string,
    indicator: string,
    refresh = false
) {
    const last = Math.max(0, count - 1)
    const current = Math.min(last, Math.max(0, page))
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setCustomId(id(current - 1))
            .setEmoji(emojis.leftarrow)
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(current === 0),
        new ButtonBuilder()
            .setCustomId(indicator)
            .setLabel(refresh ? '重新整理' : `第 ${current + 1} / ${last + 1} 頁`)
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(!refresh),
        new ButtonBuilder()
            .setCustomId(id(current + 1))
            .setEmoji(emojis.rightarrow)
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(current === last)
    )
}
