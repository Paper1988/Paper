import { viewList } from '@/Systems/Music/interactions/Playlists.js'
import { MessageFlags, type StringSelectMenuInteraction } from 'discord.js'
export default {
    id: 'library',
    async execute(i: StringSelectMenuInteraction) {
        if (i.message.flags.has(MessageFlags.Ephemeral)) await i.deferUpdate()
        else await i.deferReply({ flags: MessageFlags.Ephemeral })
        await i.editReply(await viewList(i.user.id, i.values[0]!))
    }
}
