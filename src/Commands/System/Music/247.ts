import { actionNotice } from '@/Systems/Music/MusicPresentation.js'
import { success, deferMusic, problems, sendMusicError } from '@/Systems/Music/MusicFeedback.js'
import { type ChatInputCommandInteraction } from 'discord.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { authorizeMusic } from '@/Systems/Music/MusicPermissions.js'
import { applyAction } from '@/Systems/Music/MusicActions.js'
import { MusicController } from '@/Systems/Music/MusicController.js'

export default {
    subCommand: 'music.247',
    async execute(i: ChatInputCommandInteraction, client: PaperClient) {
        await deferMusic(i)
        if (!i.guildId) return sendMusicError(i, problems.guild)
        const result = await client.musicSessions.runExclusive(i.guildId, async () => {
            const access = await authorizeMusic(i, client, 'player')
            if (!access) return
            const player = access.player
            if (!player) {
                await sendMusicError(i, problems.idle)
                return
            }
            const enabled = i.options.getBoolean('enabled') ?? !player.stayConnected
            await applyAction(client, player, 'stayConnected', enabled)
            MusicController.requestRefresh(player, client)
            return actionNotice('stayConnected', enabled)
        })
        if (result) await i.editReply(success(result))
    }
}
