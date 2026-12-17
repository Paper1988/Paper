import { authorizeMusic } from '@/Systems/Music/MusicPermissions.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import { MusicController } from '@/Systems/Music/MusicController.js'
import emojis from '@/libs/emoji/emoji.js'
import type { ButtonType } from '@/typings/component.js'
import { ButtonInteraction, EmbedBuilder, MessageFlags } from 'discord.js'

const RECOMMENDATION_LIMIT = 5

export default {
    id: 'related',
    async execute(interaction: ButtonInteraction, client: PaperClient) {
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

            const access = await authorizeMusic(interaction, client, 'read')
            if (!access) return
            const added = access.permissions.enqueue && music.isCurrent(player)
            if (added) {
                await music.enqueue(player.guildId, recommendations)
                await MusicController.updatePlayerStatus(player, client)
            }

            const embed = new EmbedBuilder()
                .setColor(0xa3a3a3)
                .setTitle(added ? '已加入推薦歌曲' : '推薦歌曲')
                .setDescription(
                    recommendations
                        .map(
                            (track, index: number) =>
                                `**${index + 1}.** [${track.title}](${track.uri}) · ${track.author || '未知作者'}`
                        )
                        .join('\n')
                )
                .setFooter({ text: `依照目前播放歌曲推薦 · 共 ${recommendations.length} 首` })

            return interaction.editReply({ embeds: [embed] })
        } catch (error) {
            console.error('[Music Related] 推薦歌曲失敗:', error)
            return interaction.editReply({
                content: `${emojis.outage} | 推薦歌曲時發生錯誤，請稍後再試。`
            })
        }
    }
} satisfies ButtonType
