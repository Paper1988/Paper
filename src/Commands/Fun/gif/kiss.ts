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
    subCommand: 'gif.kiss',
    async execute(interaction: ChatInputCommandInteraction) {
        const executor = interaction.user
        const target = interaction.options.getUser('member', true)

        if (target.id === executor.id) {
            return interaction.reply({
                components: [
                    paperCard('# 不可以親吻自己！\n換個對象吧。', 'warning').components[0]!
                ],
                flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
            })
        }

        await interaction.reply({
            components: [
                paperCard(`# 親親\n${executor} ${target}\n\n正在尋找合適的 GIF…`, 'loading')
                    .components[0]!
            ],
            flags: MessageFlags.IsComponentsV2
        })

        try {
            const gifUrl = await getGifUrl('kiss')
            if (
                typeof gifUrl !== 'string' ||
                !URL.canParse(gifUrl) ||
                !/^https?:$/.test(new URL(gifUrl).protocol)
            ) {
                throw new Error('GIF API returned an invalid URL')
            }

            const container = paperCard(
                `# 親親\n${executor} 親了一下 ${target}。`,
                'neutral'
            ).components[0]!.addMediaGalleryComponents(
                new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(gifUrl))
            )

            await interaction.editReply({ components: [container] })
        } catch (error) {
            console.error('[gif.kiss] Failed to fetch GIF:', error)
            await interaction.editReply({
                components: [
                    paperCard(`# 親親\nGIF 暫時找不到了，請稍後再試。`, 'error').components[0]!
                ]
            })
        }
    }
} as SubCommandType
