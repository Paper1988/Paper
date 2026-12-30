import { preferences } from '@/Systems/GiveawayPreferences.js'
import type { ButtonInteraction } from 'discord.js'
export default { id: 'notify-end', execute: (i: ButtonInteraction) => preferences(i, 'notifyEnd') }
