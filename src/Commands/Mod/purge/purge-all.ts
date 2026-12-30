import { paperMessage } from '@/Systems/UI/PaperMessage.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import results from '@/Systems/PurgeFunction.js'
import emojis from '@/libs/emoji/emoji.js'
import {
    ChatInputCommandInteraction,
    Collection,
    Message,
    type PartialMessage,
    TextChannel
} from 'discord.js'

export default {
    subCommand: 'purge.all',
    async execute(interaction: ChatInputCommandInteraction) {
        let amount = interaction.options.getInteger('count') ?? 0
        if (amount > 100) amount = 100
        const channel = interaction.channel as TextChannel
        const fetch = await channel.messages.fetch({ limit: amount })
        if (fetch.size === 0) {
            return interaction
                .reply(
                    paperMessage(
                        {
                            content: `${emojis.warning} | 沒有訊息可以清除！`
                        },
                        'warning'
                    )
                )
                .then(deleteMessageAfter)
        }

        const deletedMessages: Collection<string, Message<boolean> | PartialMessage | undefined> =
            await channel.bulkDelete(fetch, true)
        await results(deletedMessages, interaction, '清除頻道訊息')
    }
}
