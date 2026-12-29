import { showList } from './list.js'
import type { ButtonInteraction } from 'discord.js'
export default { id: 'giveaway-refresh', execute: (i: ButtonInteraction) => showList(i, true) }
