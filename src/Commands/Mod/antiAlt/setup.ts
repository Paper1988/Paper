import { paperMessage } from '@/Systems/UI/PaperMessage.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import emojis from '@/libs/emoji/emoji.js'
import { sendModeratorLog } from '@/Systems/ModeratorLog.js'
import DB from '@/Structures/Schemas/AntiAlt.js'
import type { SubCommandType } from '@/typings/command.js'
import { ChatInputCommandInteraction, EmbedBuilder, MessageFlags, TextChannel } from 'discord.js'

export default {
    subCommand: 'anti-alt.setup',
    async execute(interaction: ChatInputCommandInteraction) {
        const options = interaction.options
        const { guild } = interaction

        const LogsChannel = options.getChannel('channel')

        try {
            await DB.findOneAndUpdate(
                { GuildID: guild!.id },
                { LogsChannel: LogsChannel!.id },
                { returnDocument: 'after', upsert: true }
            )
        } catch (error) {
            console.error('[AntiAlt] Failed to configure log channel:', error)
            return interaction.reply(
                paperMessage(
                    {
                        content: `${emojis.warning} | 設定失敗，請稍後再試。`,
                        flags: MessageFlags.Ephemeral
                    },
                    'error'
                )
            )
        }

        await sendModeratorLog(interaction, {
            action: '設定反小號日誌',
            details: [`反小號日誌頻道：<#${LogsChannel!.id}>`]
        })

        const LogsSetup = new EmbedBuilder()
            .setDescription(`${emojis.correct} | 成功設定日誌`)
            .setColor('#43b581')

        await (guild!.channels.cache.get(LogsChannel!.id)! as TextChannel)
            .send({ embeds: [LogsSetup] })
            .then(async (m) => {
                await interaction.reply(
                    paperMessage(
                        {
                            content: `${emojis.correct} | 完成!`,
                            flags: MessageFlags.Ephemeral
                        },
                        'success'
                    )
                )
                deleteMessageAfter(m, 10_000)
            })
            .catch(() => {
                return interaction.reply(
                    paperMessage(
                        {
                            content: `${emojis.warning} | 無法設定日誌頻道，請檢察機器人的權限!`,
                            flags: MessageFlags.Ephemeral
                        },
                        'warning'
                    )
                )
            })
    }
} as SubCommandType
