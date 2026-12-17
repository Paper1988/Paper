import MusicDB from '@/Structures/Schemas/MusicDB.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import { MusicController } from '@/Systems/Music/MusicController.js'
import emojis from '@/libs/emoji/emoji.js'
import type { ButtonType } from '@/typings/component.js'
import { MessageFlags, type ButtonInteraction, type GuildMember } from 'discord.js'

export default {
    id: 'loop',
    async execute(interaction: ButtonInteraction, client: PaperClient) {
        if (!(await MusicController.validateDJRole(interaction, client))) return

        await interaction.deferReply()
        const member = interaction.member! as GuildMember
        const guild = interaction.guild!
        const VoiceChannel = member.voice.channel

        if (!(await MusicController.validateVoiceChannel(interaction, client, VoiceChannel))) return

        const music = client.musicManager
        const player = await music?.getPlayer(interaction.guildId!)
        if (!music || !player?.currentTrack) {
            return await interaction
                .editReply({
                    content: `${emojis.warning} | 目前沒有正在播放的音樂!`
                })
                .then(deleteMessageAfter)
        }

        const loop = player.loop === 'off' ? 'track' : player.loop === 'track' ? 'queue' : 'off'
        await music.setLoop(player.guildId, loop)

        await MusicController.updatePlayerStatus(player, client)

        await MusicDB.findOneAndUpdate(
            { GuildID: guild.id },
            { repeatMode: loop !== 'off' ? (loop == 'queue' ? 2 : 1) : 0 },
            { returnDocument: 'after', upsert: true }
        )

        return await interaction
            .editReply({
                content: `<:loop1:1265560917345570918> | 成功切換重複播放模式: ${
                    loop !== 'off'
                        ? loop == 'queue'
                            ? '<:loop2:1265560938417754213>整個清單'
                            : '<:looponce:1265560956193210399>單曲'
                        : emojis.xmark
                }`
            })
            .then(deleteMessageAfter)
    }
} satisfies ButtonType
