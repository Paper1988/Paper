import { authorizeMusic } from '@/Systems/Music/MusicPermissions.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import emojis from '@/libs/emoji/emoji.js'
import type { ButtonType } from '@/typings/component.js'
import {
    ActionRowBuilder,
    ButtonInteraction,
    MessageFlags,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle
} from 'discord.js'

export default {
    id: 'changeSource',
    async execute(interaction: ButtonInteraction, client: PaperClient) {
        const access = await authorizeMusic(interaction, client, 'track')
        if (!access) return
        const { player } = access
        const currentTrack = player?.currentTrack
        if (!player || !currentTrack) {
            return interaction.reply({
                content: `${emojis.warning} | 目前沒有正在播放的音樂!`,
                flags: MessageFlags.Ephemeral
            })
        }

        const query = [currentTrack.author, currentTrack.title].filter(Boolean).join(' ')
        const input = new TextInputBuilder()
            .setCustomId('query')
            .setLabel('搜尋歌曲版本')
            .setPlaceholder('輸入歌曲名稱或演唱者，不接受網址')
            .setStyle(TextInputStyle.Short)
            .setMaxLength(100)
            .setRequired(true)
            .setValue(query.slice(0, 100))

        const modal = new ModalBuilder()
            .setCustomId('changeSource')
            .setTitle('更換歌曲版本')
            .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input))

        await interaction.showModal(modal)
    }
} satisfies ButtonType
