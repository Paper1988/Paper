import { preferences } from '@/Systems/GiveawayPreferences.js'
import type { ButtonInteraction } from 'discord.js'
export default {
    id: 'notify-reminder',
    execute: (i: ButtonInteraction) => preferences(i, 'notifyReminder')
}
