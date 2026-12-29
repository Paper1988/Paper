import { paperCard } from '@/Systems/UI/PaperMessage.js'
import type { SubCommandType } from '@/typings/command.js'
import {
    ChatInputCommandInteraction,
    MediaGalleryBuilder,
    MediaGalleryItemBuilder,
    MessageFlags
} from 'discord.js'
import { getGifUrl } from '@/Systems/API/Gif.js'

export default {
    subCommand: 'gif.wink',
    async execute(interaction: ChatInputCommandInteraction) {
        const executor = interaction.user

        await interaction.reply({
            components: [
                paperCard(`# 眨眼\n${executor} 準備來個俏皮眨眼…\n\n正在尋找合適的 GIF…`, 'loading')
                    .components[0]!
            ],
            flags: MessageFlags.IsComponentsV2
        })

        try {
            const gifUrl = await getGifUrl('wink')
            if (!URL.canParse(gifUrl) || !/^https?:$/.test(new URL(gifUrl).protocol)) {
                throw new Error('GIF API returned an invalid URL')
            }

            const container = paperCard(
                `# 眨眼\n${executor} 俏皮地眨了眨眼。`,
                'neutral'
            ).components[0]!.addMediaGalleryComponents(
                new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(gifUrl))
            )
            await interaction.editReply({ components: [container] })
        } catch (error) {
            console.error('[gif.wink] Failed to fetch GIF:', error)
            await interaction.editReply({
                components: [
                    paperCard('# 眨眼\nGIF 暫時找不到了，請稍後再試。', 'error').components[0]!
                ]
            })
        }
    }
} as SubCommandType
