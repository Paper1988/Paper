import { authorizeMusic } from '@/Systems/Music/MusicPermissions.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import emojis from '@/libs/emoji/emoji.js'
import type { ButtonType } from '@/typings/component.js'
import type { ButtonInteraction } from 'discord.js'

export default {
    id: 'stop',
    async execute(interaction: ButtonInteraction, client: PaperClient) {
        await interaction.deferReply()

        const music = client.musicManager
        const access = await authorizeMusic(interaction, client, 'player')
        if (!access) return
        const { player } = access
        if (!music || !player?.currentTrack) {
            return await interaction
                .editReply({
                    content: `${emojis.warning} | 目前沒有正在播放的音樂!`
                })
                .then(deleteMessageAfter)
        }

        // The track/queue end handler completes the controller after the stop.
        if (!music.isCurrent(player)) {
            return interaction.editReply({
                content: `${emojis.warning} | 播放狀態已變更，請重新操作。`
            })
        }

        await music.stop(player.guildId)

        return await interaction
            .editReply({
                content: '<:stop:1265562218498363422> | 成功停止音樂'
            })
            .then(deleteMessageAfter)
    }
} satisfies ButtonType
