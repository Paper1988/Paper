import { preferences } from '@/Systems/GiveawayPreferences.js'
import type { ChatInputCommandInteraction } from 'discord.js'
export default {
    subCommand: 'giveaway.notification',
    execute: (i: ChatInputCommandInteraction) => preferences(i)
}
