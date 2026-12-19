import { authorizeMusic } from '@/Systems/Music/MusicPermissions.js'
import emojis from '@/libs/emoji/emoji.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import type { ButtonType } from '@/typings/component.js'
import type { ButtonInteraction } from 'discord.js'

export default {
    id: 'shuffle',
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

        await music.shuffle(player.guildId)

        return interaction
            .editReply({
                content: '<:shuffle:1265561846690222081> | 成功隨機打亂歌曲'
            })
            .then(deleteMessageAfter)
    }
} satisfies ButtonType
