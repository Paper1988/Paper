import { pagination } from '@/Systems/UI/PaperPagination.js'
import { paperMessage } from '@/Systems/UI/PaperMessage.js'
import { actorFor, scopeFor } from '@/Systems/GiveawayPermissions.js'
import Giveaway from '@/Structures/Schemas/Giveaway.js'
import { dashboardLink } from '@/Systems/GiveawayPanel.js'
import {
    ButtonBuilder,
    ButtonInteraction,
    ButtonStyle,
    ContainerBuilder,
    MessageFlags,
    SectionBuilder,
    TextDisplayBuilder
} from 'discord.js'

const size = 5
export async function showList(i: ButtonInteraction, refresh = false) {
    if (!i.inCachedGuild() || !i.member.permissions.has('ManageGuild')) {
        return i.reply(
            paperMessage(
                { flags: MessageFlags.Ephemeral, content: '需要管理伺服器權限。' },
                'warning'
            )
        )
    }
    if (refresh) await i.deferUpdate()
    else await i.deferReply({ flags: MessageFlags.Ephemeral })
    const requested = Number(i.customId.split('/')[1] ?? 0)
    const query = {
        ...scopeFor(actorFor(i.member, i.guildId)),
        ended: false,
        state: { $in: ['ACTIVE' as const, 'PAUSED' as const, null] },
        hasError: { $ne: true }
    }
    const total = await Giveaway.countDocuments(query)
    const last = Math.max(0, Math.ceil(total / size) - 1)
    const page = Math.min(last, Number.isSafeInteger(requested) && requested > 0 ? requested : 0)
    const rows = await Giveaway.find(query)
        .sort({ endAt: 1, _id: 1 })
        .skip(page * size)
        .limit(size)
    const panel = new ContainerBuilder()
        .setAccentColor(0x818cf8)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                '## 活動管理　·　' + total + ' 場\n-# 第 ' + (page + 1) + ' / ' + (last + 1) + ' 頁'
            )
        )
    for (const g of rows) {
        const paused = g.state === 'PAUSED'
        const link =
            'https://discord.com/channels/' + g.guildId + '/' + g.channelId + '/' + g.messageId
        const info = paused ? '已暫停' : '截止 <t:' + Math.floor(g.endAt.getTime() / 1000) + ':R>'
        panel.addSectionComponents(
            new SectionBuilder()
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(
                        '**' +
                            g.prize +
                            '**\n' +
                            info +
                            ' · ' +
                            g.participants.length +
                            ' 人參加 · ' +
                            g.winnerCount +
                            ' 名 · [查看活動](' +
                            link +
                            ')'
                    )
                )
                .setButtonAccessory(
                    new ButtonBuilder()
                        .setCustomId('giveaway-end/' + g.messageId)
                        .setStyle(ButtonStyle.Secondary)
                        .setLabel('提前開獎')
                        .setDisabled(paused)
                )
        )
    }
    if (!rows.length) {
        panel.addTextDisplayComponents(
            new TextDisplayBuilder().setContent('目前沒有進行中或暫停的抽獎。')
        )
    }
    const nav = pagination(
        page,
        last + 1,
        (n) => 'giveaway-refresh/' + n,
        'giveaway-refresh/' + page,
        true
    )
    const link = dashboardLink(i.guildId)
    if (link) nav.addComponents(link)
    panel.addActionRowComponents(nav)
    return i.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [panel],
        allowedMentions: { parse: [] }
    })
}
export default { id: 'giveaway-list', execute: (i: ButtonInteraction) => showList(i) }
