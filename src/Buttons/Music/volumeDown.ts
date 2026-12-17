import { authorizeMusic } from '@/Systems/Music/MusicPermissions.js'
import MusicDB from '@/Structures/Schemas/MusicDB.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import { MusicController } from '@/Systems/Music/MusicController.js'
import emojis from '@/libs/emoji/emoji.js'
import type { ButtonType } from '@/typings/component.js'
import type { ButtonInteraction } from 'discord.js'

export default {
    id: 'volumeDown',
    async execute(interaction: ButtonInteraction, client: PaperClient) {
        await interaction.deferReply()

        const music = client.musicManager
        const access = await authorizeMusic(interaction, client, 'volume', 'down')
        if (!access) return
        const { player } = access
        if (!music || !player?.currentTrack) {
            return await interaction
                .editReply({
                    content: `${emojis.warning} | 目前沒有正在播放的音樂!`
                })
                .then(deleteMessageAfter)
        }

        const volume = access.target!
        if (volume === player.volume) {
            return interaction.editReply('音量已達可調整的界限。').then(deleteMessageAfter)
        }
        await music.setVolume(player.guildId, volume)

        await MusicController.updatePlayerStatus(player, client)

        await MusicDB.findOneAndUpdate(
            { GuildID: player.guildId },
            { volume },
            { returnDocument: 'after', upsert: true }
        )
        return await interaction
            .editReply({
                content: `<:speaker_low:1265561976663310386> | 成功設置音量: \`${volume}%\``
            })
            .then(deleteMessageAfter)
    }
} satisfies ButtonType
