import { paperEdit, paperMessage } from '@/Systems/UI/PaperMessage.js'
import type { CommandType } from '@/typings/command.js'
import translate from '@iamtraction/google-translate'
import {
    ApplicationCommandType,
    ContextMenuCommandBuilder,
    ContextMenuCommandInteraction,
    EmbedBuilder,
    MessageFlags
} from 'discord.js'

export default {
    data: new ContextMenuCommandBuilder()
        .setName('translate')
        .setNameLocalization('zh-TW', '翻譯')
        .setNameLocalization('ja', '翻訳する')
        .setType(ApplicationCommandType.Message)
        .setContexts(0, 1, 2)
        .setIntegrationTypes(0, 1),
    async execute(interaction: ContextMenuCommandInteraction) {
        const targetMessage = await interaction.channel?.messages.fetch(interaction.targetId)
        const text = targetMessage?.content

        if (!text) {
            return interaction.reply(
                paperMessage(
                    {
                        content: '<:warning:1265562532857380936> | 無法翻譯空白訊息!',
                        flags: MessageFlags.Ephemeral
                    },
                    'warning'
                )
            )
        }

        await interaction.reply(
            paperMessage(
                {
                    content:
                        '<a:discord_loading:1342772648282689546> | 正在翻譯你的訊息至**繁體中文**...',
                    flags: MessageFlags.Ephemeral
                },
                'loading'
            )
        )

        await translate(text, { to: 'zh-tw' })
            .then(async (res) => {
                const trans =
                    res.from.text.didYouMean || res.from.text.autoCorrected
                        ? res.from.text.value
                        : res.text

                // 獲取原始語言名稱
                const langName = `${res.from.language.iso} → zh-tw`

                const successEmbed = new EmbedBuilder()
                    .setTitle('<:translate:1265562430902243410> | 成功翻譯訊息')
                    .setColor('Green')
                    .setTimestamp()
                    .addFields(
                        { name: '翻譯前: ', value: `\`\`\`${text}\`\`\``, inline: false },
                        {
                            name: '翻譯後: ',
                            value: `\`\`\`${trans}\`\`\``,
                            inline: false
                        },
                        { name: '語言: ', value: `${langName}`, inline: false }
                    )

                await interaction.editReply(
                    paperEdit(
                        {
                            content: '',
                            embeds: [successEmbed]
                        },
                        'success'
                    )
                )
            })
            .catch((err) => {
                console.error('翻譯失敗', err)
                return interaction.editReply(
                    paperEdit(
                        {
                            embeds: [
                                new EmbedBuilder()
                                    .setColor('Red')
                                    .setDescription(
                                        `<:warning:1265562532857380936> | 翻譯失敗，請稍後再試。`
                                    )
                                    .setFooter({ text: '請協助回報!' })
                            ]
                        },
                        'error'
                    )
                )
            })
    }
} as CommandType
