import { paperMessage, paperEdit } from '@/Systems/UI/PaperMessage.js'
import { access, announcement } from '@/Systems/Announcement.js'
import type { CommandType } from '@/typings/command.js'
import { sendModeratorLog } from '@/Systems/ModeratorLog.js'
import {
    ChannelType,
    ChatInputCommandInteraction,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
    PermissionFlagsBits,
    SlashCommandBuilder,
    TextChannel
} from 'discord.js'

export default {
    data: new SlashCommandBuilder()
        .setName('announcement')
        .setNameLocalization('zh-TW', '公告')
        .setNameLocalization('ja', 'アナウンス')
        .setDescription('Create an announcement embed.')
        .setDescriptionLocalization('zh-TW', '建立公告訊息，留空開啟 Dashboard 編輯器')
        .setDescriptionLocalization('ja', '埋め込みアナウンスを作成します。')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        .addStringOption((option) =>
            option
                .setName('title')
                .setNameLocalization('zh-TW', '標題')
                .setNameLocalization('ja', 'タイトル')
                .setDescription('The announcement title.')
                .setDescriptionLocalization('zh-TW', '公告標題')
                .setDescriptionLocalization('ja', 'アナウンスのタイトル')
                .setMaxLength(256)
                .setRequired(false)
        )
        .addStringOption((option) =>
            option
                .setName('description')
                .setNameLocalization('zh-TW', '訊息')
                .setNameLocalization('ja', 'メッセージ')
                .setDescription('Announcement text. Use \\n to start a new line.')
                .setDescriptionLocalization('zh-TW', '公告內容，輸入 \\n 可換行')
                .setDescriptionLocalization('ja', '本文。\\n で改行できます。')
                .setMaxLength(4000)
                .setRequired(false)
        )
        .addChannelOption((option) =>
            option
                .setName('channel')
                .setNameLocalization('zh-TW', '頻道')
                .setNameLocalization('ja', 'チャンネル')
                .setDescription('Where to post the announcement. Defaults to this channel.')
                .setDescriptionLocalization('zh-TW', '公告發送頻道，預設為目前頻道')
                .setDescriptionLocalization('ja', '投稿先。省略すると現在のチャンネルになります。')
                .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                .setRequired(false)
        )
        .addStringOption((option) =>
            option
                .setName('color')
                .setNameLocalization('zh-TW', '顏色')
                .setNameLocalization('ja', 'カラー')
                .setDescription('Hex color, for example #00ff00.')
                .setDescriptionLocalization('zh-TW', '十六進位色碼，例如 #00ff00')
                .setDescriptionLocalization('ja', '16進カラーコード。例: #00ff00')
                .setMaxLength(7)
                .setRequired(false)
        )
        .addStringOption((option) =>
            option
                .setName('footer')
                .setNameLocalization('zh-TW', '頁腳')
                .setNameLocalization('ja', 'フッター')
                .setDescription('Optional footer text.')
                .setDescriptionLocalization('zh-TW', '選填的頁腳文字')
                .setDescriptionLocalization('ja', '任意のフッターテキスト')
                .setMaxLength(2048)
                .setRequired(false)
        )
        .addBooleanOption((option) =>
            option
                .setName('timestamp')
                .setNameLocalization('zh-TW', '時間戳')
                .setNameLocalization('ja', 'タイムスタンプ')
                .setDescription('Whether to show the current timestamp.')
                .setDescriptionLocalization('zh-TW', '是否顯示時間戳')
                .setDescriptionLocalization('ja', 'タイムスタンプを表示するか')
                .setRequired(false)
        )
        .addStringOption((option) =>
            option
                .setName('ping')
                .setNameLocalization('zh-TW', '標註')
                .setNameLocalization('ja', 'メンション')
                .setDescription('Optionally mention everyone or online members.')
                .setDescriptionLocalization('zh-TW', '選擇是否標註所有人或在線成員')
                .setDescriptionLocalization(
                    'ja',
                    '全員またはオンラインのメンバーにメンションします。'
                )
                .setRequired(false)
                .addChoices(
                    { name: '@everyone', value: '@everyone' },
                    { name: '@here', value: '@here' }
                )
        ),
    async execute(interaction: ChatInputCommandInteraction) {
        const { options, user, guild } = interaction
        if (!guild) {
            return interaction.reply(
                paperMessage(
                    {
                        content: '此指令只能在伺服器中使用。',
                        flags: MessageFlags.Ephemeral
                    },
                    'warning'
                )
            )
        }

        const title = options.getString('title')
        const message = options.getString('description')?.replace(/\\n/g, '\n')
        const ping = options.getString('ping')
        const targetChannel = (options.getChannel('channel') as TextChannel) ?? interaction.channel
        if (!title && !message) {
            const base = process.env.PAPER_DASHBOARD_URL
            if (
                !base ||
                !URL.canParse(base) ||
                new URL(base).username ||
                new URL(base).password ||
                !/^https?:\/\//.test(base)
            ) {
                return interaction.reply(
                    paperMessage(
                        {
                            content: '尚未設定 Dashboard 網址，請直接填入公告標題與內容。',
                            flags: MessageFlags.Ephemeral
                        },
                        'warning'
                    )
                )
            }
            const url = new URL(`/dashboard/guilds/${guild.id}/announcements`, base)
            if (targetChannel) url.searchParams.set('channelId', targetChannel.id)
            return interaction.reply(
                paperMessage(
                    {
                        content: '即時預覽公告，確認後再發送。',
                        components: [
                            new ActionRowBuilder<ButtonBuilder>().addComponents(
                                new ButtonBuilder()
                                    .setStyle(ButtonStyle.Link)
                                    .setURL(url.href)
                                    .setLabel('開啟公告編輯器')
                            )
                        ],
                        flags: MessageFlags.Ephemeral
                    },
                    'confirmation'
                )
            )
        }
        const payload = announcement(
            {
                title,
                description: message,
                ping,
                color: options.getString('color'),
                timestamp: options.getBoolean('timestamp'),
                footer: options.getString('footer')
            },
            user
        )
        if (!payload) {
            return interaction.reply(
                paperMessage(
                    {
                        content:
                            '請填入標題與內容，確認色碼為 #RRGGBB，包含作者及頁尾共限 6000 字。',
                        flags: MessageFlags.Ephemeral
                    },
                    'warning'
                )
            )
        }
        if (!targetChannel || targetChannel.isDMBased() || !targetChannel.isSendable()) {
            return interaction.reply(
                paperMessage(
                    {
                        content: '請選擇伺服器文字頻道。',
                        flags: MessageFlags.Ephemeral
                    },
                    'warning'
                )
            )
        }
        const actor = guild.members.cache.get(user.id) ?? (await guild.members.fetch(user.id))
        const rights = access(targetChannel, actor)
        if (!rights || (ping && !rights.canPing)) {
            return interaction.reply(
                paperMessage(
                    {
                        content:
                            '請確認你有管理訊息權限、Paper 可嵌入連結，且雙方都有目標頻道發送及所需的標註權限。',
                        flags: MessageFlags.Ephemeral
                    },
                    'warning'
                )
            )
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral })

        try {
            await targetChannel.send(payload)
        } catch (error) {
            console.error('[Announcement Command] Failed to send announcement:', error)
            return interaction.editReply(
                paperEdit(
                    {
                        content: '公告發送失敗，請確認機器人的頻道權限後再試。'
                    },
                    'error'
                )
            )
        }

        await sendModeratorLog(interaction, {
            action: '發布公告',
            details: [`標題：${title}`, `公告頻道：<#${targetChannel.id}>`, `標註：${ping ?? '無'}`]
        })

        return interaction.editReply(
            paperEdit(
                {
                    content: `公告已成功發布至 <#${targetChannel.id}>。`
                },
                'success'
            )
        )
    }
} as CommandType
