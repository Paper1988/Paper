import { confirmDraw } from '@/Systems/GiveawayConfirmation.js'
import type { ButtonInteraction } from 'discord.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
export default {
    id: 'giveaway-reroll',
    execute: (i: ButtonInteraction, client: PaperClient) => confirmDraw(i, client, 'reroll')
}
