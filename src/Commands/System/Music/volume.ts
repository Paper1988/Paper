import { authorizeMusic } from '@/Systems/Music/MusicPermissions.js'
import emojis from '@/libs/emoji/emoji.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import MusicDB from '@/Structures/Schemas/MusicDB.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import { MusicController } from '@/Systems/Music/MusicController.js'
import type { SubCommandType } from '@/typings/command.js'
import { ChatInputCommandInteraction, MessageFlags } from 'discord.js'

export default {
    subCommand: 'music.volume',
    async execute(interaction: ChatInputCommandInteraction, client: PaperClient) {
        const { options, guild } = interaction
        const Volume = options.getNumber('percent')!

        const music = client.musicManager
        const access = await authorizeMusic(interaction, client, 'volume', Volume)
        if (!access) return
        const { player } = access
        if (!music || !player?.currentTrack) {
            return await interaction
                .reply({
                    content: `${emojis.warning} | 目前沒有正在播放的音樂!`,
                    flags: MessageFlags.Ephemeral
                })
                .then(deleteMessageAfter)
        }

        await music.setVolume(player.guildId, Volume)

        await MusicController.updatePlayerStatus(player, client)

        await MusicDB.findOneAndUpdate(
            { GuildID: guild!.id },
            { volume: Volume },
            { returnDocument: 'after', upsert: true }
        )
        if (Volume < 50 && Volume > 0) {
            return await interaction
                .reply({
                    content: `<:speaker_low:1265561976663310386> | 成功設定音量: \`${Volume}%\``
                })
                .then(deleteMessageAfter)
        } else if (Volume == 0) {
            return await interaction
                .reply({
                    content: '<:speaker_mute:1265561998192807936> | 成功設定音量: \`0%\`'
                })
                .then(deleteMessageAfter)
        } else if (Volume >= 50) {
            return await interaction
                .reply({
                    content: `<:speaker:1265561928533807146> | 成功設定音量: \`${Volume}%\``
                })
                .then(deleteMessageAfter)
        }
    }
} as SubCommandType
