import {
    showLoading,
    deferMusic,
    issue,
    problems,
    fromFailure,
    sendMusicError
} from '@/Systems/Music/MusicFeedback.js'
import { authorizeMusic } from '@/Systems/Music/MusicPermissions.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { MusicController } from '@/Systems/Music/MusicController.js'
import { MusicRepository } from '@/Systems/Music/MusicRepository.js'
import type { MusicManager } from '@/Systems/Music/MusicManager.js'
import type { MusicPlayerSnapshot } from '@/Systems/Music/types.js'
import { Logger } from '@/libs/utils/logger.js'
import { cacheDel, cacheGetJson } from '@/libs/utils/redis.js'
import type { SubCommandType } from '@/typings/command.js'
import { ChatInputCommandInteraction, GuildMember } from 'discord.js'

interface CachedTrack {
    title: string
    author: string
    duration: number
    uri: string
    identifier: string
    thumbnail?: string
    sourceName: string
}

export default {
    subCommand: 'music.play',
    async execute(interaction: ChatInputCommandInteraction, client: PaperClient) {
        const { options, channel, guild } = interaction
        const member = interaction.member! as GuildMember
        const voiceChannel = member.voice.channel

        const skip = options.getBoolean('skip', false)
        const search = options.getString('search')!

        await deferMusic(interaction)
        if (!(await MusicController.validateVoiceChannel(interaction, client, voiceChannel))) return

        try {
            const music = client.musicManager
            if (!music) return sendMusicError(interaction, problems.unavailable)

            await showLoading(interaction, '正在搜尋歌曲…')
            const actualSearchValue = await resolveSearchQuery(interaction, search)
            if (!actualSearchValue) return

            const result = await music.search({
                query: actualSearchValue,
                requesterId: interaction.user.id
            })

            if (!(await validateSearchResult(interaction, result))) return

            const settings = await MusicRepository.fetchGuildSettings(guild!.id)
            const added = await client.musicSessions.runExclusive(guild!.id, async () => {
                const checkVoice = () =>
                    authorizeMusic(interaction, client, 'enqueue', voiceChannel!.id)
                if (!(await checkVoice())) return
                const player = await music.getOrCreatePlayer({
                    guildId: guild!.id,
                    voiceChannelId: voiceChannel!.id,
                    textChannelId: channel!.id,
                    volume: settings.volume,
                    loop: settings.repeatMode,
                    stayConnected: settings.stayConnected,
                    autoPlay: settings.autoplay
                })
                const checkPlayback = () =>
                    authorizeMusic(
                        interaction,
                        client,
                        skip && player.currentTrack ? 'track' : 'enqueue',
                        voiceChannel!.id
                    )
                const before = await checkPlayback()
                if (!before) return
                if (before.player?.playbackId !== player.playbackId) {
                    await sendMusicError(interaction, problems.stale)
                    return
                }
                await addTracksToQueue(music, guild!.id, result)
                const after = await checkPlayback()
                if (!after) return
                const latest = after.player
                if (latest && latest.playbackId === player.playbackId) {
                    await handlePlayback(music, latest, skip && !!player.currentTrack)
                }

                return true
            })
            if (!added) return
            await interaction.deleteReply().catch(() => {})

            if (search.startsWith('tk_')) {
                await cacheDel(`music:track:${interaction.user.id}:${search}`).catch((error) =>
                    Logger.error('清除搜尋快取失敗', error)
                )
            }
        } catch (error) {
            await sendMusicError(
                interaction,
                fromFailure(error, issue('播放失敗，請稍後再試。', 'service'))
            )
        }
    }
} as SubCommandType

/**
 * 解析使用者的搜尋字串 (處理 Token 以及 YouTube 阻擋)
 */
async function resolveSearchQuery(
    interaction: ChatInputCommandInteraction,
    search: string
): Promise<string | null> {
    if (search.startsWith('tk_')) {
        const trackInfo = await cacheGetJson<CachedTrack>(
            `music:track:${interaction.user.id}:${search}`
        ).catch((error) => {
            Logger.error('解析 token 時發生錯誤:', error)
            return null
        })

        if (!trackInfo) {
            await sendMusicError(interaction, issue('搜尋結果已過期，請重新搜尋歌曲。', 'expired'))
            return null
        }
        return trackInfo.uri
    }

    const cleanUrl = sanitizeSpotifyUrl(search)
    const isYouTube = cleanUrl.includes('youtube.com') || cleanUrl.includes('youtu.be')

    if (isYouTube) {
        await sendMusicError(
            interaction,
            issue('不支援直接播放 YouTube 連結，請改用歌名搜尋。', 'invalid')
        )
        return null
    }

    return cleanUrl
}

/**
 * 驗證搜尋結果是否有效
 */
async function validateSearchResult(
    interaction: ChatInputCommandInteraction,
    result: Awaited<ReturnType<MusicManager['search']>>
): Promise<boolean> {
    if (result.loadType === 'error' || result.error) {
        Logger.error('搜尋發生錯誤:', result.error?.message ?? 'Unknown error')
        await sendMusicError(interaction, problems.unavailable)
        return false
    }

    if (result.loadType === 'empty' || result.tracks.length === 0) {
        await sendMusicError(interaction, problems.noResults)
        return false
    }

    return true
}

/**
 * 將歌曲加入播放清單
 */
async function addTracksToQueue(
    music: MusicManager,
    guildId: string,
    result: Awaited<ReturnType<MusicManager['search']>>
): Promise<void> {
    const tracks = result.loadType === 'playlist' ? result.tracks : result.tracks.slice(0, 1)

    if (tracks.length > 0) await music.enqueue(guildId, tracks)
}

/**
 * 處理播放與跳過邏輯
 */
async function handlePlayback(
    music: MusicManager,
    player: MusicPlayerSnapshot,
    skip: boolean | null
): Promise<void> {
    if (skip && player.currentTrack) {
        await music.skip(player.guildId)
    } else if (!player.playing && !player.paused) {
        await music.play(player.guildId)
    }
}

function sanitizeSpotifyUrl(url: string): string {
    if (url.includes('spotify.com')) {
        return url.split('?')[0] ?? url
    }
    return url
}
