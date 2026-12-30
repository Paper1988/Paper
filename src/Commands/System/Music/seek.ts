import emojis from '@/libs/emoji/emoji.js'
import {
    success,
    deferMusic,
    issue,
    problems,
    fromFailure,
    sendMusicError
} from '@/Systems/Music/MusicFeedback.js'
import { seekLatest } from '@/Systems/Music/MusicOperation.js'
import { MusicController } from '@/Systems/Music/MusicController.js'
import { authorizeMusic } from '@/Systems/Music/MusicPermissions.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import type { SubCommandType } from '@/typings/command'
import { ChatInputCommandInteraction } from 'discord.js'

export default {
    subCommand: 'music.seek',
    async execute(interaction: ChatInputCommandInteraction, client: PaperClient) {
        const { options } = interaction

        const music = client.musicManager
        const access = await authorizeMusic(interaction, client, 'track')
        if (!access) return
        const { player } = access
        if (!music || !player?.currentTrack) {
            return await sendMusicError(interaction, problems.idle)
        }

        const position = options.getString('time', true).trim()
        if (!/^\d+(?::[0-5]?\d)?$/.test(position)) return sendMusicError(interaction, problems.time)
        const milliseconds =
            position.split(':').reduce((total, part) => total * 60 + Number(part), 0) * 1000
        if (!Number.isSafeInteger(milliseconds)) return sendMusicError(interaction, problems.time)

        await deferMusic(interaction)
        try {
            if (
                !(await seekLatest(
                    client,
                    player,
                    milliseconds,
                    async () => !!(await authorizeMusic(interaction, client, 'track'))
                ))
            ) {
                return
            }
        } catch (error) {
            return sendMusicError(
                interaction,
                fromFailure(error, issue('無法確認播放位置，請先查看播放面板。', 'service'))
            )
        }
        MusicController.requestRefresh(player, client)
        return interaction.editReply(
            success(`成功跳至 **\`${secondsToDuration(milliseconds / 1000)}\`**`, emojis.rightarrow)
        )
    }
} as SubCommandType

const secondsToDuration = (seconds: string | number): string => {
    const totalSeconds = typeof seconds === 'string' ? parseInt(seconds, 10) : Math.floor(seconds)
    const hours = Math.floor(totalSeconds / 3600)
    const minutes = Math.floor((totalSeconds % 3600) / 60)
    const secs = totalSeconds % 60

    const pad = (num: number): string => num.toString().padStart(2, '0')

    if (hours > 0) {
        return `${pad(hours)}:${pad(minutes)}:${pad(secs)}`
    }
    return `${pad(minutes)}:${pad(secs)}`
}
