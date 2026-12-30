import { canView, eligibility } from '@/Systems/GiveawayPermissions.js'
import { editPanel, active, participate } from '@/Systems/GiveawayLifecycle.js'
import Giveaway from '@/Structures/Schemas/Giveaway.js'
import { updatePanel, feedback } from '@/Systems/GiveawayPanel.js'
import type { ButtonType } from '@/typings/component.js'
import { ButtonInteraction, MessageFlags } from 'discord.js'

export default {
    id: 'giveaway-join',
    async execute(interaction: ButtonInteraction) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral })
        const giveaway = await Giveaway.findOne({
            messageId: interaction.message.id,
            guildId: interaction.guildId,
            ...active,
            endAt: { $gt: new Date() }
        })

        if (!giveaway) {
            return interaction.editReply(feedback('目前無法參加', '活動已暫停、截止或不存在。'))
        }

        if (!interaction.inCachedGuild() || !canView(interaction.member, giveaway.channelId)) {
            return interaction.editReply(feedback('無法參加', '請確認頻道權限。'))
        }
        const errors = eligibility(interaction.member, giveaway)
        const leave = giveaway.participants.includes(interaction.user.id)
        if (!leave && errors.length > 0) {
            return interaction.editReply(feedback('未符合參加條件', errors.join('\n')))
        }

        const changed = await participate(
            giveaway.guildId,
            giveaway.messageId,
            interaction.user.id,
            leave,
            giveaway.eligibilityVersion
        )
        if (!changed) {
            return interaction.editReply(feedback('狀態已變更', '請查看「我的狀態」再試一次。'))
        }
        await interaction.editReply(
            feedback(
                leave ? '已退出抽獎' : '已成功參加抽獎',
                giveaway.prize +
                    ' · ' +
                    (leave ? '截止前仍可重新參加。' : '再次點選「參加 / 退出」即可退出。')
            )
        )
        await editPanel(giveaway.messageId, async () => {
            const fresh = await Giveaway.findOne({ _id: giveaway._id, ...active })
            if (fresh) await interaction.message.edit(updatePanel(fresh))
        }).catch(console.error)
    }
} satisfies ButtonType
