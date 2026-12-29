import { paperEdit } from '@/Systems/UI/PaperMessage.js'
import { actorFor } from '@/Systems/GiveawayPermissions.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { MessageFlags, type ModalSubmitInteraction } from 'discord.js'
export default {
    id: 'end-giveaway-modal',
    async execute(i: ModalSubmitInteraction, client: PaperClient) {
        await i.deferReply({ flags: MessageFlags.Ephemeral })
        if (!i.inCachedGuild()) {
            return i.editReply(paperEdit({ content: '請於伺服器內操作。' }, 'warning'))
        }
        try {
            const winners = await client.giveawaysManager.end(
                i.fields.getTextInputValue('giveawayId').trim(),
                actorFor(i.member, i.guildId)
            )
            return i.editReply(
                winners
                    ? '已完成操作，結果已同步到抽獎訊息。'
                    : '請確認活動狀態、參加人數及主持人或管理伺服器權限。'
            )
        } catch (error) {
            console.error(error)
            return i.editReply(
                paperEdit({ content: '暫時無法確認結果，請先查看活動訊息。' }, 'warning')
            )
        }
    }
}
