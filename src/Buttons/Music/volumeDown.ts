import { handleVolume } from '@/Systems/Music/MusicVolume.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import type { ButtonType } from '@/typings/component.js'
import type { ButtonInteraction } from 'discord.js'

export default {
    id: 'volumeDown',
    async execute(interaction: ButtonInteraction, client: PaperClient) {
        return handleVolume(interaction, client, 'down')
    }
} satisfies ButtonType
