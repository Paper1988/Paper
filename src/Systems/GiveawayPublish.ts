import { ChannelType, type GuildMember, type TextChannel } from 'discord.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import Giveaway from '@/Structures/Schemas/Giveaway.js'
import { giveawayPanel } from './GiveawayPanel.js'
export const snow = (x: unknown): x is string => typeof x === 'string' && /^\d{17,20}$/.test(x)
export const integer = (x: unknown, min: number, max: number) =>
    typeof x === 'number' && Number.isSafeInteger(x) && x >= min && x <= max
export type Input = {
    prize: string
    description: string
    winnerCount: number
    durationMinutes: number
    requiredRoles: string[]
    blacklistedRoles: string[]
    minAccountAge: number
    minServerTime: number
}
export function validInput(v: Input, member: GuildMember) {
    if (
        typeof v.prize !== 'string' ||
        !v.prize.trim() ||
        v.prize.length > 200 ||
        typeof v.description !== 'string' ||
        v.description.length > 1500 ||
        !integer(v.winnerCount, 1, 100) ||
        !integer(v.durationMinutes, 1, 525600)
    ) {
        return false
    }
    if (!integer(v.minAccountAge, 0, 36500) || !integer(v.minServerTime, 0, 36500)) return false
    for (const ids of [v.requiredRoles, v.blacklistedRoles]) {
        if (
            !Array.isArray(ids) ||
            ids.length > 10 ||
            !ids.every(
                (id) => snow(id) && id !== member.guild.id && member.guild.roles.cache.has(id)
            )
        ) {
            return false
        }
    }
    const ids = [...v.requiredRoles, ...v.blacklistedRoles]
    return new Set(ids).size === ids.length
}
export const defaults: Omit<Input, 'prize' | 'winnerCount' | 'durationMinutes'> = {
    description: '',
    requiredRoles: [],
    blacklistedRoles: [],
    minAccountAge: 0,
    minServerTime: 0
}

export function writable(member: GuildMember, channelId: string) {
    const channel = member.guild.channels.cache.get(channelId)
    const bot = member.guild.members.me
    if (
        channel?.type === ChannelType.GuildText &&
        bot &&
        channel.permissionsFor(member)?.has(['ViewChannel', 'SendMessages']) &&
        channel
            .permissionsFor(bot)
            ?.has(['ViewChannel', 'SendMessages', 'EmbedLinks', 'ReadMessageHistory'])
    ) {
        return channel
    }
}
export async function publishGiveaway(
    client: PaperClient,
    member: GuildMember,
    channel: TextChannel,
    v: Input,
    guildId: string,
    nonce?: string,
    checkpoint?: (id: string, startAt: number) => Promise<void>,
    receipt?: { id: string; startAt: number }
) {
    const startAt = receipt?.startAt ?? Date.now(),
        endAt = startAt + v.durationMinutes * 60000
    const {
        description,
        winnerCount,
        requiredRoles,
        blacklistedRoles,
        minAccountAge,
        minServerTime
    } = v
    const prize = v.prize.trim()
    const message = receipt
        ? await channel.messages.fetch({ message: receipt.id, force: true })
        : await channel.send({
              ...(nonce ? { nonce, enforceNonce: true } : {}),
              ...giveawayPanel(member.user, prize, description, winnerCount, new Date(endAt), v)
          })
    if (receipt && message.author.id !== client.user?.id) throw Error('Invalid publication receipt')
    if (checkpoint && !receipt) await checkpoint(message.id, startAt)
    try {
        await client.giveawaysManager.saveGiveaway(message.id, {
            guildId,
            ...(nonce && { planId: nonce }),
            messageId: message.id,
            channelId: channel.id,
            hostedBy: member.id,
            prize,
            description,
            winnerCount,
            startAt,
            endAt,
            requiredRoles,
            blacklistedRoles,
            minAccountAge,
            minServerTime,
            participants: [],
            winners: []
        })
    } catch (e) {
        if (!nonce && !(await Giveaway.exists({ messageId: message.id }))) {
            await message.delete().catch(console.error)
        }
        throw e
    }
    return { messageId: message.id, url: message.url }
}
