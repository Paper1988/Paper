import { PaperFeedback } from '@/Systems/UI/PaperFeedback.js'
import Settings from '@/Structures/Schemas/GiveawayNotification.js'
import { feedback } from './GiveawayPanel.js'
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
    type ButtonInteraction,
    type ChatInputCommandInteraction
} from 'discord.js'
const options = {
    startOptIn: ['start', '新活動'],
    notifyReminder: ['reminder', '截止提醒'],
    notifyWin: ['win', '中獎'],
    notifyEnd: ['end', '未中獎']
}
export async function preferences(
    i: ButtonInteraction | ChatInputCommandInteraction,
    key?: keyof typeof options
) {
    if (!i.guildId) return PaperFeedback.notify(i, '請在伺服器內設定。', 'warning')
    if (i.isButton()) await i.deferUpdate()
    else await i.deferReply({ flags: MessageFlags.Ephemeral })
    const scope = { guildId: i.guildId, userId: i.user.id }
    const settings = (await Settings.findOne(scope)) ?? new Settings(scope)
    if (key) {
        settings[key] = !settings[key]
        await settings.save()
    }
    const row = new ActionRowBuilder<ButtonBuilder>()
    for (const field of Object.keys(options) as (keyof typeof options)[]) {
        const [id, label] = options[field]
        row.addComponents(
            new ButtonBuilder()
                .setCustomId('notify-' + id)
                .setLabel(label + (settings[field] ? ' · 開' : ' · 關'))
                .setStyle(settings[field] ? ButtonStyle.Success : ButtonStyle.Secondary)
        )
    }
    return i.editReply({
        ...feedback(
            '抽獎私訊通知',
            '新活動通知需主動開啟。截止提醒和開獎通知僅適用於已參加的活動。',
            row
        ),
        embeds: [],
        content: null
    })
}
