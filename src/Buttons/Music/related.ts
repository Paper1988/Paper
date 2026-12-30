import { deferMusic, success, issue, sendMusicError } from '@/Systems/Music/MusicFeedback.js'
import { Logger } from '@/libs/utils/logger.js'
import { execute as routeMusic } from '@/Systems/Music/interactions/Router.js'
import { cacheDel, cacheGetJson } from '@/libs/utils/redis.js'
import type { MusicTrack } from '@/Systems/Music/types.js'
import { authorizeMusic } from '@/Systems/Music/MusicPermissions.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { MusicController } from '@/Systems/Music/MusicController.js'
import type { ButtonType } from '@/typings/component.js'
import { MessageFlags, type ButtonInteraction } from 'discord.js'

// Previously issued Redis previews remain usable until their original expiry.
interface Preview {
    playbackKey: string
    tracks: MusicTrack[]
}

function previewKey(interaction: ButtonInteraction, token: string) {
    return `music:related:${interaction.guildId}:${interaction.user.id}:${token}`
}

async function enqueuePreview(interaction: ButtonInteraction, client: PaperClient, token: string) {
    if (
        interaction.message.flags.has(MessageFlags.Ephemeral) &&
        interaction.message.flags.has(MessageFlags.IsComponentsV2)
    ) {
        await interaction.deferUpdate()
    } else {
        await deferMusic(interaction)
    }
    const key = previewKey(interaction, token)
    const music = client.musicManager
    const guildId = interaction.guildId!
    const result = await client.musicSessions.runExclusive(guildId, async () => {
        const preview = await cacheGetJson<Preview>(key)
        if (!preview) return '推薦清單已過期，請重新查看推薦歌曲。'
        const access = await authorizeMusic(interaction, client, 'enqueue')
        if (!access) return
        const { player } = access
        if (
            !music ||
            !player?.currentTrack ||
            !preview.playbackKey ||
            player.playbackId.description !== preview.playbackKey ||
            !music.isCurrent(player)
        ) {
            return '播放歌曲已變更，請重新查看推薦歌曲。'
        }
        const queued = new Set(player.queue.map((track) => track.identifier))
        const tracks = preview.tracks.filter((track) => !queued.has(track.identifier))
        if (!tracks.length) return '推薦歌曲已在佇列中。'
        await music.enqueue(guildId, tracks)
        await cacheDel(key).catch((error) => Logger.error('清除推薦歌曲快取失敗', error))
        return player
    })
    if (!result) return
    if (typeof result === 'string') {
        return sendMusicError(interaction, issue(result, 'expired'))
    }
    await interaction.editReply(success('已將推薦歌曲加入佇列。'))
    MusicController.requestRefresh(result, client)
}

export default {
    id: 'related',
    async execute(interaction: ButtonInteraction, client: PaperClient, [token]: string[] = []) {
        return token ? enqueuePreview(interaction, client, token) : routeMusic(interaction, client)
    }
} satisfies ButtonType
