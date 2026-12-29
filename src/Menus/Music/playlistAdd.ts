import { success, feedback, issue, sendMusicError } from '@/Systems/Music/MusicFeedback.js'
import { MessageFlags, type StringSelectMenuInteraction } from 'discord.js'
import { lookup } from '@/Systems/Music/interactions/Session.js'
import { saveSong } from '@/Systems/Music/interactions/Library.js'
export default {
    id: 'playlist-add',
    async execute(i: StringSelectMenuInteraction) {
        const data = lookup(i, i.customId.split(':')[1]!, true)
        const track = data?.tracks[Number(i.values[0])]
        if (!data?.playlist || !track || data.kind !== 'save') {
            return sendMusicError(i, issue('選單已失效，請重新搜尋。', 'expired'))
        }
        if (i.message.flags.has(MessageFlags.Ephemeral)) await i.deferUpdate()
        else await i.deferReply({ flags: MessageFlags.Ephemeral })
        const result = await saveSong(i.user.id, track, [data.playlist])
        await i.editReply(typeof result === 'string' ? success(result) : feedback(result))
    }
}
