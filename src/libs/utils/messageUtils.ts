import type { InteractionResponse, Message } from 'discord.js'

export const DEFAULT_DELETE_TIME = 15 * 1000

/**
 * 在指定時間後自動刪除訊息
 * 此為通用工具函數，不限於音樂功能，亦被其他模組使用
 */
export const deleteMessageAfter = (
    msg: InteractionResponse | Message,
    time = DEFAULT_DELETE_TIME
): void => {
    if (!msg) return
    setTimeout(() => {
        msg.delete().catch(() => {})
    }, time)
}
