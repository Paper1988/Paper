import { preferences } from '@/Systems/GiveawayPreferences.js'
import type { ButtonInteraction } from 'discord.js'
export default {
    id: 'notify-start',
    execute: (i: ButtonInteraction) => preferences(i, 'startOptIn')
}
