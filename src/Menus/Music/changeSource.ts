import {
    fromFailure,
    issue,
    problems,
    sendMusicError,
    success,
    deferMusic
} from '@/Systems/Music/MusicFeedback.js'
import { authorizeMusic } from '@/Systems/Music/MusicPermissions.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { cacheGetJson } from '@/libs/utils/redis.js'
import { MessageFlags } from 'discord.js'
import type { MusicTrack } from '@/Systems/Music/types.js'
import type { MenuType } from '@/typings/component.js'
import { type StringSelectMenuInteraction } from 'discord.js'

interface CachedSourceChoices {
    guildId: string
    userId: string
    playbackKey: string
    currentIdentifier: string
    currentUri: string | null
    candidates: MusicTrack[]
}

export default {
    id: 'changeSource',
    async execute(rawInteraction, client: PaperClient, [token]: string[] = []) {
        const interaction = rawInteraction as StringSelectMenuInteraction
        const guild = interaction.guild
        const music = client.musicManager
        if (!guild || !music || !token) {
            return sendMusicError(interaction, issue('這個版本選單已失效，請重新操作。', 'expired'))
        }

        if (
            interaction.message.flags?.has(MessageFlags.Ephemeral) &&
            interaction.message.flags.has(MessageFlags.IsComponentsV2)
        ) {
            await interaction.deferUpdate()
        } else await deferMusic(interaction)
        const cached = await cacheGetJson<CachedSourceChoices>(
            `music:source:${interaction.user.id}:${token}`
        ).catch(() => null)
        if (!cached || cached.guildId !== guild.id || cached.userId !== interaction.user.id) {
            return sendMusicError(interaction, issue('搜尋結果已過期，請重新搜尋版本。', 'expired'))
        }

        const selectedIndex = Number(interaction.values[0])
        if (
            !Number.isInteger(selectedIndex) ||
            selectedIndex < 0 ||
            selectedIndex >= cached.candidates.length
        ) {
            return sendMusicError(interaction, issue('無效的歌曲版本，請重新搜尋。', 'invalid'))
        }

        const selected = cached.candidates[selectedIndex]
        if (!selected?.encoded || !selected.identifier || selected.sourceName !== 'youtube') {
            return sendMusicError(interaction, issue('找不到這個歌曲版本，請重新搜尋。', 'warning'))
        }

        const access = await authorizeMusic(interaction, client, 'track')
        if (!access) return
        const { player } = access
        const currentTrack = player?.currentTrack
        if (
            !player ||
            !currentTrack ||
            !cached.playbackKey ||
            player.playbackId.description !== cached.playbackKey ||
            currentTrack.identifier !== cached.currentIdentifier ||
            currentTrack.uri !== cached.currentUri
        ) {
            return sendMusicError(interaction, problems.stale)
        }

        try {
            if (!(await music.replaceTrack(guild.id, currentTrack, selected))) {
                await sendMusicError(interaction, problems.stale)
                return
            }
            await interaction.editReply(
                success(`已切換版本：**${selected.title}** · ${selected.author}`)
            )
        } catch (error) {
            await sendMusicError(
                interaction,
                fromFailure(error, issue('更換版本失敗，請稍後再試。', 'service'))
            )
        }
    }
} satisfies MenuType
