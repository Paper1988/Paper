import { handleVolume } from '@/Systems/Music/MusicVolume.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import type { SubCommandType } from '@/typings/command.js'
import type { ChatInputCommandInteraction } from 'discord.js'

export default {
    subCommand: 'music.volume',
    async execute(interaction: ChatInputCommandInteraction, client: PaperClient) {
        return handleVolume(interaction, client, interaction.options.getNumber('percent', true))
    }
} as SubCommandType
