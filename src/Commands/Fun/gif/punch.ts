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
    subCommand: 'gif.punch',
    async execute(interaction: ChatInputCommandInteraction) {
        const executor = interaction.user
        const target = interaction.options.getUser('member', true)

        if (target.id === executor.id) {
            return interaction.reply({
                components: [
                    paperCard('# 不可以攻擊自己！\n換個對象吧。', 'warning').components[0]!
                ],
                flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
            })
        }

        await interaction.reply({
            components: [
                paperCard(`# 揍揍\n${executor} ${target}\n\n正在尋找合適的 GIF…`, 'loading')
                    .components[0]!
            ],
            flags: MessageFlags.IsComponentsV2
        })

        try {
            const gifUrl = await getGifUrl('punch')
            if (
                typeof gifUrl !== 'string' ||
                !URL.canParse(gifUrl) ||
                !/^https?:$/.test(new URL(gifUrl).protocol)
            ) {
                throw new Error('GIF API returned an invalid URL')
            }

            const container = paperCard(
                `# 揍揍\n${executor} 揍了一頓 ${target}。`,
                'neutral'
            ).components[0]!.addMediaGalleryComponents(
                new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(gifUrl))
            )

            await interaction.editReply({ components: [container] })
        } catch (error) {
            console.error('[gif.punch] Failed to fetch GIF:', error)
            await interaction.editReply({
                components: [
                    paperCard(`# 揍揍\nGIF 暫時找不到了，請稍後再試。`, 'error').components[0]!
                ]
            })
        }
    }
} as SubCommandType
