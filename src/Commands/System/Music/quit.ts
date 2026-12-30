import emojis from '@/libs/emoji/emoji.js'
import { success, deferMusic, problems, sendMusicError } from '@/Systems/Music/MusicFeedback.js'
import { runMusicAction } from '@/Systems/Music/MusicActions.js'
import { authorizeMusic } from '@/Systems/Music/MusicPermissions.js'
import { PaperClient } from '@/Structures/classes/PaperClient.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import type { SubCommandType } from '@/typings/command.js'
import { ChatInputCommandInteraction } from 'discord.js'

export default {
    subCommand: 'music.quit',
    async execute(interaction: ChatInputCommandInteraction, client: PaperClient) {
        await deferMusic(interaction)
        const music = client.musicManager
        const access = await authorizeMusic(interaction, client, 'player')
        if (!access) return
        const { player } = access

        if (!music || !player) return sendMusicError(interaction, problems.idle)
        await runMusicAction(client, player, 'disconnect')

        await interaction
            .editReply(success('成功退出語音頻道!', emojis.leave))
            .then(deleteMessageAfter)
    }
} as SubCommandType
