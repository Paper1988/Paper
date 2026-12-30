import { showStats } from './stats.js'
import type { ButtonInteraction } from 'discord.js'
export default {
    id: 'giveaway-refresh-stats',
    execute: (i: ButtonInteraction) => showStats(i, true)
}
