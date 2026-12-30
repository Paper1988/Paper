import { type RepliableInteraction } from 'discord.js'
import { paperCard } from './PaperMessage.js'
import { sendPrivate } from './PaperInteraction.js'
import type { Tone } from './PaperTheme.js'

export const PaperFeedback = {
    success: (text: string) => paperCard(text, 'success'),
    loading: (text: string) => paperCard(text, 'loading'),
    warning: (text: string) => paperCard(text, 'warning'),
    error: (text: string) => paperCard(text, 'error'),
    notify: (i: RepliableInteraction, text: string, tone: Tone = 'info') =>
        sendPrivate(i, paperCard(text, tone))
}
