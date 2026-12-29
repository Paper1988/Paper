import { paperEdit } from '@/Systems/UI/PaperMessage.js'
import { giveawayPanel, feedback } from '@/Systems/GiveawayPanel.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import Giveaway from '@/Structures/Schemas/Giveaway.js'
import { MessageFlags, ModalSubmitInteraction, TextChannel } from 'discord.js'

interface RequirementOptions {
    requiredRoles?: string[]
    blacklistedRoles?: string[]
    minAccountAge?: number
    minServerTime?: number
}

const MAX_DURATION_MINUTES = 525600

function parseRequirements(input: string): RequirementOptions {
    const options: RequirementOptions = {}

    for (const line of input.split(/\r?\n/)) {
        const match = line.trim().match(/^(role|blacklist|age|server)\s*:\s*(.+)$/i)
        if (!line.trim()) continue
        if (!match) throw new Error('每行請使用 role、blacklist、age 或 server 加上冒號與數值。')

        const rawKey = match[1]!.toLowerCase()
        const value = match[2]!.trim()

        if (rawKey === 'role' || rawKey === 'blacklist') {
            const ids = value
                .split(/[\s,]+/)
                .map((id) => id.replace(/^<@&(\d+)>$/, '$1'))
                .filter(Boolean)

            if (ids.some((id) => !/^\d{17,20}$/.test(id))) {
                throw new Error('身分組請填寫 Discord 身分組 ID，或使用身分組提及格式。')
            }

            if (rawKey === 'role') options.requiredRoles = [...new Set(ids)]
            else options.blacklistedRoles = [...new Set(ids)]
            continue
        }

        const days = Number(value)
        if (!Number.isInteger(days) || days < 0 || days > 36500) {
            throw new Error(
                (rawKey === 'age' ? '帳號年齡' : '伺服器停留時間') +
                    '必須是 0 至 36500 的整數天數。'
            )
        }

        if (rawKey === 'age') options.minAccountAge = days
        else options.minServerTime = days
    }

    return options
}

export default {
    id: 'giveaway-modal',
    async execute(interaction: ModalSubmitInteraction, client: PaperClient) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral })

        const channelId = interaction.customId.split('/')[1]
        if (!channelId) {
            return interaction.editReply(
                paperEdit({ content: '無法辨識發布頻道，請重新建立抽獎。' }, 'warning')
            )
        }

        const channel = await client.channels.fetch(channelId)
        if (
            !interaction.memberPermissions?.has('ManageGuild') ||
            !(channel instanceof TextChannel) ||
            channel.guildId !== interaction.guildId ||
            !channel.permissionsFor(interaction.user.id)?.has(['ViewChannel', 'SendMessages']) ||
            !channel.guild.members.me ||
            !channel
                .permissionsFor(channel.guild.members.me)
                ?.has(['ViewChannel', 'SendMessages', 'ReadMessageHistory'])
        ) {
            return interaction.editReply(
                paperEdit({ content: '找不到指定的文字頻道，請重新建立抽獎。' }, 'warning')
            )
        }

        const prize = interaction.fields.getTextInputValue('prize').trim()
        const duration = Number(interaction.fields.getTextInputValue('duration').trim())
        const winners = Number(interaction.fields.getTextInputValue('winners').trim())
        const description = interaction.fields.getTextInputValue('description').trim()
        const requirements = interaction.fields.getTextInputValue('requirements').trim()

        if (!prize) {
            return interaction.editReply(paperEdit({ content: '請填寫獎品名稱。' }, 'warning'))
        }

        if (!Number.isInteger(duration) || duration < 1 || duration > MAX_DURATION_MINUTES) {
            return interaction.editReply(
                paperEdit(
                    {
                        content: '活動時間必須是 1 至 525600 分鐘之間的整數（最多一年）。'
                    },
                    'warning'
                )
            )
        }

        if (!Number.isInteger(winners) || winners < 1 || winners > 100) {
            return interaction.editReply(
                paperEdit({ content: '得獎人數必須是 1 至 100 之間的整數。' }, 'warning')
            )
        }

        let requirementOptions: RequirementOptions
        try {
            requirementOptions = parseRequirements(requirements)
            const { requiredRoles = [], blacklistedRoles = [] } = requirementOptions
            const roles = [...requiredRoles, ...blacklistedRoles]
            if (
                requiredRoles.length > 10 ||
                blacklistedRoles.length > 10 ||
                new Set(roles).size !== roles.length ||
                roles.some((id) => !channel.guild.roles.cache.has(id) || id === channel.guildId)
            ) {
                throw new Error('請使用此伺服器的身分組，每類最多 10 個，限定與排除不得重疊。')
            }
        } catch (error) {
            return interaction.editReply(
                paperEdit(
                    {
                        content:
                            error instanceof Error
                                ? error.message
                                : '參加條件格式不正確，請檢查後重試。'
                    },
                    'warning'
                )
            )
        }

        const startAt = new Date()
        const endAt = new Date(startAt.getTime() + duration * 60_000)
        let messageId: string | undefined
        let giveawaySaved = false
        try {
            const message = await channel.send(
                giveawayPanel(
                    interaction.user,
                    prize,
                    description,
                    winners,
                    endAt,
                    requirementOptions
                )
            )
            messageId = message.id

            const giveawayData = {
                messageId: message.id,
                guildId: channel.guild.id,
                channelId: channel.id,
                startAt: startAt.getTime(),
                endAt: endAt.getTime(),
                winnerCount: winners,
                prize,
                hostedBy: interaction.user.id,
                participants: [] as string[],
                winners: [] as string[],
                description,
                ...requirementOptions
            }
            await client.giveawaysManager.saveGiveaway(message.id, giveawayData)
            giveawaySaved = true

            return interaction.editReply(
                feedback(
                    '已發布抽獎',
                    prize + ' · <#' + channel.id + '>\n[前往活動](' + message.url + ')'
                )
            )
        } catch (error) {
            console.error('建立抽獎失敗：', error)

            if (messageId && !giveawaySaved) {
                const persisted = await Giveaway.exists({ messageId }).catch(() => null)
                if (persisted) {
                    client.giveawaysManager.scheduleEnd(messageId, endAt.getTime() - Date.now())
                } else {
                    await channel.messages.delete(messageId).catch(() => null)
                }
            }

            if (giveawaySaved) {
                return interaction.editReply(
                    paperEdit(
                        {
                            content: '抽獎已發布，但確認訊息發送失敗。活動仍可正常參加。'
                        },
                        'error'
                    )
                )
            }

            return interaction.editReply(
                paperEdit(
                    {
                        content:
                            '建立抽獎時發生錯誤，請稍後再試。如果活動訊息已出現，請先查看進行中的活動清單。'
                    },
                    'error'
                )
            )
        }
    }
}
