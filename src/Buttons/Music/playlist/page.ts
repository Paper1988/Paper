import { deferMusic } from '@/Systems/Music/MusicFeedback.js'
import { legacyPage } from '@/Systems/Music/interactions/Playlists.js'
import type { ButtonType } from '@/typings/component.js'
import type { ButtonInteraction } from 'discord.js'
export default {
    id: 'playlist-page',
    async execute(i: ButtonInteraction) {
        await deferMusic(i)
        await i.editReply(await legacyPage(i.user.id, i.customId))
    }
} satisfies ButtonType
