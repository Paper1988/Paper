import { MessageFlags, type RepliableInteraction } from 'discord.js'
import type { paperCard } from './PaperMessage.js'

export async function sendPrivate(
    i: RepliableInteraction,
    card: ReturnType<typeof paperCard>,
    replace = false
) {
    const payload = {
        ...card,
        flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral] as const
    }
    if (!i.deferred && !i.replied) return i.reply(payload)
    // A deferred update can point at a public controller.
    if (i.ephemeral === true && (!i.replied || replace)) return i.editReply(card)
    return i.followUp(payload)
}
