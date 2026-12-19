import { randomUUID } from 'node:crypto'
import { cacheDel, cacheGetJson, cacheSetJsonWithTTL } from '@/libs/utils/redis.js'
import type { MusicTrack } from '@/Systems/Music/types.js'
import { authorizeMusic } from '@/Systems/Music/MusicPermissions.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import { MusicController } from '@/Systems/Music/MusicController.js'
import emojis from '@/libs/emoji/emoji.js'
import type { ButtonType } from '@/typings/component.js'
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonInteraction,
    ButtonStyle,
    EmbedBuilder,
    MessageFlags
} from 'discord.js'

const RECOMMENDATION_LIMIT = 5

interface Preview {
    playbackKey: string
    tracks: MusicTrack[]
}

function previewKey(interaction: ButtonInteraction, token: string) {
    return `music:related:${interaction.guildId}:${interaction.user.id}:${token}`
}

async function enqueuePreview(interaction: ButtonInteraction, client: PaperClient, token: string) {
    await interaction.deferUpdate()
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
        await cacheDel(key).catch(console.error)
        return player
    })
    if (!result) return
    if (typeof result === 'string') {
        return interaction.editReply({ content: result, components: [] })
    }
    await interaction.editReply({ content: '已將推薦歌曲加入佇列。', components: [] })
    await MusicController.updatePlayerStatus(result, client)
}

export default {
    id: 'related',
    async execute(interaction: ButtonInteraction, client: PaperClient, [token]: string[] = []) {
        if (token) return enqueuePreview(interaction, client, token)
        await interaction.deferReply({ flags: MessageFlags.Ephemeral })

        const music = client.musicManager
        const player = await music?.getPlayer(interaction.guildId!)
        const currentTrack = player?.currentTrack

        if (!music || !player || !currentTrack) {
            return interaction
                .editReply({
                    content: `${emojis.warning} | 目前沒有正在播放的音樂!`
                })
                .then(deleteMessageAfter)
        }

        try {
            const query = `similar to ${currentTrack.author || ''} ${currentTrack.title}`.trim()
            const result = await music.search({
                query,
                requesterId: interaction.user.id
            })

            if (result.loadType === 'error') {
                throw new Error(result.error?.message ?? 'Music search failed')
            }

            const queuedIdentifiers = new Set([
                currentTrack.identifier,
                ...player.queue.map((track) => track.identifier)
            ])

            const recommendations = result.tracks
                .filter((track) => !queuedIdentifiers.has(track.identifier))
                .slice(0, RECOMMENDATION_LIMIT)

            if (recommendations.length === 0) {
                return interaction.editReply({
                    content: `${emojis.warning} | 暫時找不到新的推薦歌曲，試試稍後再按一次。`
                })
            }

            // Viewing recommendations is read-only, including for listeners in voice.
            const components: ActionRowBuilder<ButtonBuilder>[] = []
            const playbackKey = player.playbackId.description
            if (playbackKey && music.isCurrent(player)) {
                const id = randomUUID()
                const preview: Preview = { playbackKey, tracks: recommendations }
                try {
                    await cacheSetJsonWithTTL(previewKey(interaction, id), preview, 120)
                    components.push(
                        new ActionRowBuilder<ButtonBuilder>().addComponents(
                            new ButtonBuilder()
                                .setCustomId(`related:${id}`)
                                .setStyle(ButtonStyle.Primary)
                                .setLabel('加入推薦歌曲')
                        )
                    )
                } catch (error) {
                    console.error('[Music Related] 無法暫存推薦歌曲:', error)
                }
            }

            const embed = new EmbedBuilder()
                .setColor(0xa3a3a3)
                .setTitle('推薦歌曲')
                .setDescription(
                    recommendations
                        .map(
                            (track, index: number) =>
                                `**${index + 1}.** [${track.title}](${track.uri}) · ${track.author || '未知作者'}`
                        )
                        .join('\n')
                )
                .setFooter({ text: `依照目前播放歌曲推薦 · 共 ${recommendations.length} 首` })

            return interaction.editReply({ embeds: [embed], components })
        } catch (error) {
            console.error('[Music Related] 推薦歌曲失敗:', error)
            return interaction.editReply({
                content: `${emojis.outage} | 推薦歌曲時發生錯誤，請稍後再試。`
            })
        }
    }
} satisfies ButtonType
