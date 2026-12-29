import type { Interaction } from 'discord.js'
import { CONFIG } from './interactionUtils.js'
import { reportError } from '@/Systems/UI/PaperError.js'
import { PaperFeedback } from '@/Systems/UI/PaperFeedback.js'

export async function handleInteractionError(error: unknown, interaction: Interaction) {
    console.error('[Interaction Error]', error)
    if (error && typeof error === 'object' && 'code' in error && error.code === 10062) {
        await interaction.user
            .send(PaperFeedback.warning(CONFIG.MESSAGES.INTERACTION_EXPIRED))
            .catch(() => undefined)
        return
    }
    await reportError(interaction, CONFIG.MESSAGES.UNKNOWN_ERROR)
}
