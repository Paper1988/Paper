import { confirmationRow } from '@/Systems/UI/PaperConfirmation.js'
import { paperMessage, paperEdit } from '@/Systems/UI/PaperMessage.js'
import {
    ComponentType,
    ChatInputCommandInteraction,
    EmbedBuilder,
    MessageFlags,
    SlashCommandBuilder
} from 'discord.js'

const CONFIRM_TIMEOUT_MS = 30_000

export default {
    developer: true,
    data: new SlashCommandBuilder()
        .setName('shutdown')
        .setNameLocalization('zh-TW', '安全關機')
        .setDescription('Safely shut down the Paper bot')
        .setDescriptionLocalization('zh-TW', '安全關閉 Paper Discord Bot'),
    async execute(interaction: ChatInputCommandInteraction) {
        const confirmation = new EmbedBuilder()
            .setColor(0xa3a3a3)
            .setTitle('安全關閉 Paper')
            .setDescription(
                '這會停止排程工作、關閉 API 伺服器與資料庫連線，並讓 Bot 正常退出。\n\n**確定要關閉嗎？**'
            )
            .setFooter({ text: '此操作會立即讓 Bot 離線。' })

        const ownerId = interaction.user.id
        const expiresAt = Date.now() + CONFIRM_TIMEOUT_MS
        const row = confirmationRow(
            `shutdown:confirm:${ownerId}:${expiresAt}`,
            `shutdown:cancel:${ownerId}:${expiresAt}`,
            '確認關機'
        )

        await interaction.reply(
            paperMessage(
                {
                    embeds: [confirmation],
                    components: [row],
                    flags: MessageFlags.Ephemeral
                },
                'confirmation'
            )
        )

        setTimeout(async () => {
            try {
                const reply = await interaction.fetchReply()
                if (
                    !reply.components.some(
                        (component) => component.type === ComponentType.ActionRow
                    )
                ) {
                    return
                }
                for (const button of row.components) button.setDisabled(true)

                await interaction.editReply(
                    paperEdit(
                        {
                            embeds: [
                                new EmbedBuilder()
                                    .setColor(0xa3a3a3)
                                    .setTitle('確認已逾時')
                                    .setDescription('沒有執行關機，Paper 會繼續運作。')
                            ],
                            components: [row]
                        },
                        'warning'
                    )
                )
            } catch {
                // The interaction may have expired or the message may have been deleted.
            }
        }, CONFIRM_TIMEOUT_MS).unref?.()
    }
}
