import { paperMessage } from '@/Systems/UI/PaperMessage.js'
import { insights } from '@/Systems/GiveawayInsights.js'
import Giveaway from '@/Structures/Schemas/Giveaway.js'
import { actorFor, scopeFor } from '@/Systems/GiveawayPermissions.js'
import { feedback } from '@/Systems/GiveawayPanel.js'
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
    type ButtonInteraction
} from 'discord.js'

export async function showStats(i: ButtonInteraction, refresh = false) {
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
    const actor = actorFor(i.member, i.guildId)
    const scope = { ...scopeFor(actor), archived: { $ne: true } }
    const [totals, recent, hosts, winners] = await Promise.all([
        insights(actor),
        Giveaway.find({
            ...scope,
            ended: true,
            state: { $in: ['ENDED', null] },
            hasError: { $ne: true }
        })
            .sort({ endedAt: -1, endAt: -1 })
            .select('prize winners guildId channelId messageId replacementId')
            .limit(5)
            .lean(),
        Giveaway.aggregate([
            { $match: scope },
            { $group: { _id: '$hostedBy', count: { $sum: 1 } } },
            { $sort: { count: -1 } },
            { $limit: 1 }
        ]),
        Giveaway.aggregate([
            {
                $match: {
                    ...scope,
                    ended: true,
                    state: { $in: ['ENDED', null] },
                    hasError: { $ne: true }
                }
            },
            { $unwind: '$winners' },
            { $group: { _id: '$winners', count: { $sum: 1 } } },
            { $sort: { count: -1 } },
            { $limit: 1 }
        ])
    ])
    const s = totals
    const lines = [
        '-# 僅統計可見頻道中仍保留的活動',
        '總活動 · ' + (s?.total ?? 0) + '　進行中 · ' + (s?.active ?? 0),
        '參與人次 · ' + (s?.participants ?? 0) + '　得獎人次 · ' + (s?.winners ?? 0),
        '已暫停 · ' + s.paused,
        '### 歷史累計（已完成）',
        '活動 · ' +
            s.completed +
            '　參加人次 · ' +
            s.allEntries +
            '　得獎人次 · ' +
            s.allWins +
            '　重抽 · ' +
            s.rerolls,
        '### 目前保留的活動'
    ]
    if (hosts[0]) lines.push('最活躍主持人 · <@' + hosts[0]._id + '>（' + hosts[0].count + ' 次）')
    if (winners[0]) {
        lines.push('最多次得獎 · <@' + winners[0]._id + '>（' + winners[0].count + ' 次）')
    }
    lines.push('### 最近開獎')
    for (const g of recent) {
        const url =
            'https://discord.com/channels/' +
            g.guildId +
            '/' +
            g.channelId +
            '/' +
            (g.replacementId || g.messageId)
        lines.push(
            '**' +
                g.prize +
                '** · ' +
                (g.winners
                    .slice(0, 3)
                    .map((id) => '<@' + id + '>')
                    .join(' ') || '無得獎者') +
                ' [查看全部 ' +
                g.winners.length +
                ' 人](' +
                url +
                ')'
        )
    }
    if (!recent.length) lines.push('尚無開獎紀錄。')
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setCustomId('giveaway-refresh-stats')
            .setLabel('重新整理')
            .setStyle(ButtonStyle.Secondary)
    )
    return i.editReply({
        ...feedback('抽獎統計', lines.join('\n'), row),
        ...(refresh && { embeds: [], content: null })
    })
}
export default { id: 'giveaway-stats', execute: (i: ButtonInteraction) => showStats(i) }
