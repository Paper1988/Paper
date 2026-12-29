import { paperCard } from '@/Systems/UI/PaperMessage.js'
import type { SubCommandType } from '@/typings/command.js'
import {
    ChatInputCommandInteraction,
    MediaGalleryBuilder,
    MediaGalleryItemBuilder,
    MessageFlags,
    SlashCommandBuilder
} from 'discord.js'
import { getGifUrl } from '@/Systems/API/Gif.js'

export default {
    subCommand: 'gif.pat',
    async execute(interaction: ChatInputCommandInteraction) {
        const target = interaction.options.getUser('member', true)
        const executor = interaction.user

        if (target.id === executor.id) {
            return interaction.reply({
                components: [paperCard('# 不可以摸自己！\n換個對象吧。', 'warning').components[0]!],
                flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
            })
        }

        await interaction.reply({
            components: [
                paperCard(
                    `# 摸摸頭\n${executor} 輕輕摸了摸 ${target} 的頭。\n\n正在尋找合適的 GIF…`,
                    'loading'
                ).components[0]!
            ],
            flags: MessageFlags.IsComponentsV2
        })

        try {
            const gifUrl = await getGifUrl('pat')
            if (typeof gifUrl !== 'string' || !URL.canParse(gifUrl)) {
                throw new Error('GIF API returned an invalid URL')
            }

            const container = paperCard(
                `# 摸摸頭\n${executor} 輕輕摸了摸 ${target} 的頭。`,
                'neutral'
            ).components[0]!.addMediaGalleryComponents(
                new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(gifUrl))
            )

            await interaction.editReply({ components: [container] })
        } catch (error) {
            console.error('[gif.pat] Failed to fetch GIF:', error)
            await interaction.editReply({
                components: [
                    paperCard(
                        `# 摸摸頭\n${executor} 想摸摸 ${target}，但 GIF 暫時找不到了。請稍後再試。`,
                        'error'
                    ).components[0]!
                ]
            })
        }
    }
} as SubCommandType
