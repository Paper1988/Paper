import {
    success,
    deferMusic,
    issue,
    problems,
    fromFailure,
    sendMusicError
} from '@/Systems/Music/MusicFeedback.js'
import { authorizeMusic } from '@/Systems/Music/MusicPermissions.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import emojis from '@/libs/emoji/emoji.js'
import { ChatInputCommandInteraction } from 'discord.js'

export default {
    subCommand: 'music.jump',
    async execute(interaction: ChatInputCommandInteraction, client: PaperClient) {
        const { options } = interaction

        const position = options.getNumber('position')!

        const music = client.musicManager
        const access = await authorizeMusic(interaction, client, 'player')
        if (!access) return
        const { player } = access
        if (!music || !player?.currentTrack) {
            return await sendMusicError(interaction, problems.idle)
        }

        if (
            !Number.isInteger(position) ||
            position === 0 ||
            position > player.queue.length ||
            -position > player.previousCount
        ) {
            return sendMusicError(
                interaction,
                issue('歌曲位置超出範圍，請確認播放佇列。', 'invalid')
            )
        }
        await deferMusic(interaction)
        try {
            const moved = await client.musicSessions.runExclusive(player.guildId, async () => {
                const refreshed = await authorizeMusic(interaction, client, 'player')
                if (!refreshed) return
                const live = refreshed.player
                if (
                    !live ||
                    !music.isCurrent(player) ||
                    live.playbackId !== player.playbackId ||
                    (position > 0 &&
                        live.queue[position - 1]?.encoded !== player.queue[position - 1]?.encoded)
                ) {
                    await sendMusicError(interaction, problems.stale)
                    return
                }
                if (position < 0) await music.previous(player.guildId, -position - 1)
                else await music.skip(player.guildId, position - 1)
                return true
            })
            if (moved) {
                await interaction.editReply(
                    success('已跳至清單位置 `' + position + '`', emojis.frontforward)
                )
            }
        } catch (error) {
            await sendMusicError(
                interaction,
                fromFailure(error, issue('無法跳轉，請確認播放佇列。', 'service'))
            )
        }
    }
}
