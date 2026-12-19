import { authorizeMusic } from '@/Systems/Music/MusicPermissions.js'
import emojis from '@/libs/emoji/emoji.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import type { ButtonType } from '@/typings/component.js'
import type { ButtonInteraction } from 'discord.js'

export default {
    id: 'skip',
    async execute(interaction: ButtonInteraction, client: PaperClient) {
        await interaction.deferReply()

        const music = client.musicManager
        const access = await authorizeMusic(interaction, client, 'track')
        if (!access) return
        const { player } = access
        if (!music || !player?.currentTrack) {
            return await interaction
                .editReply({
                    content: `${emojis.warning} | 目前沒有正在播放的音樂!`
                })
                .then(deleteMessageAfter)
        }

        if (!player.queue[0] && !player.autoPlay) {
            return await interaction
                .editReply({
                    content: `${emojis.outage} | 這是最後一首歌了!`
                })
                .then(deleteMessageAfter)
        }

        await music.skip(player.guildId)

        return await interaction
            .editReply({
                content: `${emojis.frontforward} | 成功跳過歌曲`
            })
            .then(deleteMessageAfter)
    }
} satisfies ButtonType
