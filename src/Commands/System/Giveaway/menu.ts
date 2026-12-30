import { paperMessage } from '@/Systems/UI/PaperMessage.js'
import { dashboardLink } from '@/Systems/GiveawayPanel.js'
import type { SubCommandType } from '@/typings/command.js'
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ChatInputCommandInteraction,
    ContainerBuilder,
    MessageFlags,
    PermissionsBitField,
    TextDisplayBuilder
} from 'discord.js'

const ACCENT_COLOR = 0xa3a3a3

export default {
    subCommand: 'giveaway.menu',
    async execute(interaction: ChatInputCommandInteraction) {
        if (!interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild)) {
            return interaction.reply(
                paperMessage(
                    {
                        content: '你需要「管理伺服器」權限才能管理抽獎活動。',
                        flags: MessageFlags.Ephemeral
                    },
                    'warning'
                )
            )
        }

        const panel = new ContainerBuilder()
            .setAccentColor(ACCENT_COLOR)
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        '# 抽獎管理',
                        '建立抽獎、查看參加人數，或從活動列表提前開獎。',
                        '暫停、延期與編輯資格請使用 Dashboard。',
                        '-# Paper Giveaway · 此管理介面僅自己可見'
                    ].join('\n')
                )
            )

        const actions = new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId('giveaway-create')
                .setLabel('建立抽獎')
                .setStyle(ButtonStyle.Primary)
                .setEmoji('🎁'),
            new ButtonBuilder()
                .setCustomId('giveaway-list')
                .setLabel('活動管理')
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId('giveaway-stats')
                .setLabel('活動統計')
                .setStyle(ButtonStyle.Secondary)
        )
        const link = dashboardLink(interaction.guildId!)
        if (link) actions.addComponents(link)

        await interaction.reply({
            components: [panel, actions],
            flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2
        })
    }
} as SubCommandType
