import emojis from '@/libs/emoji/emoji.js'
import {
    success,
    info,
    deferMusic,
    feedback,
    issue,
    problems,
    sendMusicError
} from '@/Systems/Music/MusicFeedback.js'
import { Logger } from '@/libs/utils/logger.js'
import Playlist from '@/Structures/Schemas/Playlist.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import type { ButtonType } from '@/typings/component.js'
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonInteraction,
    ButtonStyle,
    MessageFlags
} from 'discord.js'

export default {
    id: 'playlist-import',
    async execute(interaction: ButtonInteraction) {
        try {
            const [_, playlistId, action] = interaction.customId.split(':')

            if (
                (action === 'cancel' || action === 'overwrite') &&
                interaction.message.flags.has(MessageFlags.Ephemeral) &&
                interaction.message.flags.has(MessageFlags.IsComponentsV2)
            ) {
                await interaction.deferUpdate()
            } else await deferMusic(interaction)
            // 如果是取消操作
            if (action === 'cancel') {
                return await interaction
                    .editReply(info(`已取消匯入播放清單`))
                    .then(deleteMessageAfter)
            }

            // 獲取原始播放清單
            const sourcePlaylist = await Playlist.findById(playlistId)
            if (!sourcePlaylist) {
                return await sendMusicError(interaction, problems.missing)
            }

            // 檢查是否為播放清單主人
            if (sourcePlaylist.userId === interaction.user.id) {
                return await sendMusicError(interaction, issue('這是你自己的播放清單。', 'warning'))
            }

            // 檢查是否為私人播放清單
            if (sourcePlaylist.isPrivate && sourcePlaylist.userId !== interaction.user.id) {
                return await sendMusicError(interaction, problems.missing)
            }

            // 檢查用戶是否已有相同名稱的播放清單
            const existingPlaylist = await Playlist.findOne({
                userId: interaction.user.id,
                name: sourcePlaylist.name
            })

            if (existingPlaylist && !action) {
                const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
                    new ButtonBuilder()
                        .setCustomId(`playlist-import:${playlistId}:overwrite`)
                        .setLabel('覆蓋')
                        .setStyle(ButtonStyle.Danger),
                    new ButtonBuilder()
                        .setCustomId(`playlist-import:${playlistId}:cancel`)
                        .setLabel('取消')
                        .setEmoji(emojis.xmark)
                        .setStyle(ButtonStyle.Secondary)
                )

                const prompt = feedback(
                    issue(
                        `你已經有一個名為 **${sourcePlaylist.name}** 的播放清單了\n是否要覆蓋原有的播放清單？`
                    )
                )
                prompt.components[0]!.addActionRowComponents(row.toJSON())
                return await interaction.editReply(prompt)
            }

            // 如果是覆蓋操作
            if (action === 'overwrite' && existingPlaylist) {
                existingPlaylist.description = `從 ${interaction.user.tag} 的播放清單匯入`
                existingPlaylist.songs = sourcePlaylist.songs
                await existingPlaylist.save()

                return await interaction.editReply(
                    success(
                        `已覆蓋播放清單 **${sourcePlaylist.name}**\n共 ${sourcePlaylist.songs.length} 首歌曲`
                    )
                )
            }

            // 創建新的播放清單
            const newPlaylist = new Playlist({
                userId: interaction.user.id,
                name: sourcePlaylist.name,
                description: `從 ${interaction.user.tag} 的播放清單匯入`,
                songs: sourcePlaylist.songs,
                isPrivate: true
            })

            await newPlaylist.save()

            await interaction.editReply(
                success(
                    `已將播放清單 **${sourcePlaylist.name}** 匯入到你的播放清單中\n共 ${sourcePlaylist.songs.length} 首歌曲`
                )
            )
        } catch (error) {
            Logger.error('匯入播放清單時發生錯誤:', error)
            await sendMusicError(interaction, issue('匯入播放清單時發生錯誤。', 'service'))
        }
    }
} satisfies ButtonType
