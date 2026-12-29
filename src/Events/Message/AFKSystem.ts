import { paperMessage } from '@/Systems/UI/PaperMessage.js'
import DB from '@/Structures/Schemas/AFKSystem.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { Logger } from '@/libs/utils/logger.js'
import { EmbedBuilder, Message } from 'discord.js'

export default {
    name: 'messageCreate',
    async execute(client: PaperClient, message: Message) {
        if (!client) return
        if (!message.author || message.author.bot) return
        if (!message.guild) return

        await DB.deleteOne({
            GuildID: message.guild.id,
            UserID: message.author.id
        })
            .exec()
            .catch((err) => Logger.warn("Can't find AFK database", err))

        if (!DB) return

        if (message.mentions.members?.size) {
            await Promise.all(
                message.mentions.members.map((m) => {
                    return DB.findOne({ GuildID: message.guild?.id, UserID: m.id })
                        .exec()
                        .then(async (data) => {
                            if (data) {
                                return await message.reply(
                                    paperMessage(
                                        {
                                            embeds: [
                                                new EmbedBuilder()
                                                    .setColor('Red')
                                                    .setDescription(
                                                        `<:idle:1265560546212577352> | ${m} 已進入AFK模式\nAfk時間: <t:${data.Time}:R>\n **狀態**: ${data.Status}`
                                                    )
                                            ]
                                        },
                                        'info'
                                    )
                                )
                            }
                        })
                })
            )
        }
    }
}
