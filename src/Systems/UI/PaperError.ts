import type { Interaction } from 'discord.js'
import { PaperFeedback } from './PaperFeedback.js'
import { Logger } from '@/libs/utils/logger.js'
export async function reportError(
    i: Interaction,
    message: string,
    tone: 'error' | 'warning' = 'error'
) {
    try {
        if (i.isAutocomplete()) {
            if (!i.responded) await i.respond([])
            return
        }
        if (i.isRepliable()) await PaperFeedback.notify(i, message, tone)
    } catch (error) {
        Logger.error('無法傳送私人錯誤提示', error)
    }
}
