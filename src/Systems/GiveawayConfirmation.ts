import { actorFor, scopeFor } from '@/Systems/GiveawayPermissions.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import Giveaway from '@/Structures/Schemas/Giveaway.js'
import { feedback } from './GiveawayPanel.js'
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
    type ButtonInteraction
} from 'discord.js'

export async function confirmDraw(i: ButtonInteraction, client: PaperClient, op: 'end' | 'reroll') {
    const [, target, revision] = i.customId.split('/')
    const reroll = op === 'reroll'
    const label = reroll ? '重新抽選' : '提前開獎'
    const confirm = revision !== undefined && i.message.flags.has(MessageFlags.Ephemeral)
    if (confirm) await i.deferUpdate()
    else await i.deferReply({ flags: MessageFlags.Ephemeral })
    const fail = () =>
        i.editReply(feedback('無法' + label, '活動狀態或權限已變更，請重新確認活動。'))
    if (!i.inCachedGuild()) return fail()
    const actor = actorFor(i.member, i.guildId)
    const id = confirm || !reroll ? target : i.message.id
    if (!id) return fail()
    try {
        if (!confirm) {
            const g = await Giveaway.findOne({
                ...scopeFor(actor),
                $or: [{ messageId: id }, { replacementId: id }],

                ended: reroll,
                state: { $in: [reroll ? 'ENDED' : 'ACTIVE', null] },
                hasError: { $ne: true }
            })
            if (!g || (reroll && !g.participants.length)) return fail()
            const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
                new ButtonBuilder()
                    .setCustomId(
                        'giveaway-' + op + '/' + g.messageId + '/' + (g.updatedAt?.getTime() ?? 0)
                    )
                    .setLabel('確認' + label)
                    .setStyle(ButtonStyle.Danger),
                new ButtonBuilder()
                    .setCustomId('giveaway-' + op + '/' + g.messageId + '/cancel')
                    .setLabel('返回')
                    .setStyle(ButtonStyle.Secondary)
            )
            return i.editReply(
                feedback(
                    '確認' + label + '？',
                    g.prize +
                        ' · ' +
                        g.participants.length +
                        ' 人參加\n' +
                        (reroll ? '這會替換目前的得獎名單。' : '將立即停止接受報名並公布結果。'),
                    row
                )
            )
        }
        if (revision === 'cancel') return i.editReply(feedback('已取消操作', '抽獎活動未變更。'))
        if (Date.now() - i.message.createdTimestamp > 120000 || !/^\d+$/.test(revision)) {
            return fail()
        }
        const scoped = { ...actor, revision: Number(revision) }
        const result = reroll
            ? await client.giveawaysManager.reroll(id, scoped)
            : await client.giveawaysManager.end(id, scoped)
        return result ? i.editReply(feedback('已完成' + label, '結果已同步至活動訊息。')) : fail()
    } catch (error) {
        console.error(error)
        return i.editReply(feedback('暫時無法確認結果', '請先查看活動訊息再試。'))
    }
}
