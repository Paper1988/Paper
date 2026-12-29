import { canView } from '@/Systems/GiveawayPermissions.js'
import Giveaway from '@/Structures/Schemas/Giveaway.js'
import { feedback } from '@/Systems/GiveawayPanel.js'
import { MessageFlags, type ButtonInteraction } from 'discord.js'

export default {
    id: 'giveaway-status',
    async execute(i: ButtonInteraction) {
        await i.deferReply({ flags: MessageFlags.Ephemeral })
        const g = await Giveaway.findOne({
            $or: [{ messageId: i.message.id }, { replacementId: i.message.id }],
            guildId: i.guildId,
            channelId: i.channelId
        })
        if (!g || !i.inCachedGuild() || !canView(i.member, g.channelId)) {
            return i.editReply(feedback('查無活動', '活動可能已移除或超過保留期限。'))
        }
        const joined = g.participants.includes(i.user.id)
        const result =
            g.state === 'CANCELLED'
                ? '活動已取消'
                : g.state === 'DRAWING'
                  ? '開獎中'
                  : g.state === 'FAILED'
                    ? '暫時無法確認結果'
                    : g.ended
                      ? g.winners.includes(i.user.id)
                          ? '恭喜中獎！'
                          : joined
                            ? '本輪未中獎'
                            : '已結束'
                      : g.state === 'PAUSED'
                        ? '活動暫停中'
                        : g.endAt.getTime() <= Date.now()
                          ? '已截止，等待開獎'
                          : joined
                            ? '已登記，等待開獎。'
                            : '點選「參加 / 退出」即可報名。'
        return i.editReply(feedback(g.prize, (joined ? '已參加' : '未參加') + ' · ' + result))
    }
}
