import type { MusicPlayerSnapshot } from './types.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'

export class MusicStateManager {
    static getControllerMessageId(
        client: PaperClient,
        player: Pick<MusicPlayerSnapshot, 'guildId'>
    ): string | undefined {
        return client.musicSessions.getControllerMessageId(player.guildId)
    }

    static setControllerMessageId(
        client: PaperClient,
        player: Pick<MusicPlayerSnapshot, 'guildId'>,
        messageId: string
    ): void {
        client.musicSessions.setControllerMessageId(player.guildId, messageId)
    }

    static resetControllerMessageId(
        client: PaperClient,
        player: Pick<MusicPlayerSnapshot, 'guildId'>
    ): void {
        client.musicSessions.setControllerMessageId(player.guildId, undefined)
    }
}
