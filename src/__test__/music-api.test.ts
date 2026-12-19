import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import MusicDB from '@/Structures/Schemas/MusicDB.js'
import { MusicSessionManager } from '@/Systems/Music/MusicSessionManager.js'
import { MusicRepository } from '@/Systems/Music/MusicRepository.js'
import volumeCommand from '@/Commands/System/Music/volume.js'
import volumeUp from '@/Buttons/Music/volumeUp.js'
import volumeDown from '@/Buttons/Music/volumeDown.js'
import { Collection, type ChatInputCommandInteraction, type ButtonInteraction } from 'discord.js'
import settingsCommand from '@/Commands/System/Music/settings.js'
import { ApiServer } from '@/api/server.js'

describe('Dashboard music integration', () => {
    it('enforces authentication, membership, DJ policy and per-route limits', async () => {
        const guildId = '123456789012345678'
        const id = '234567890123456789'
        const roles = new Set<string>()
        const voice = { channelId: 'vc', channel: { id: 'vc' } }
        const states = new Collection<string, unknown>()
        const members = new Map<string, unknown>()
        const guild = {
            id: guildId,
            roles: { cache: new Set(['dj']) },
            voiceStates: { cache: states },
            members: {
                cache: members,
                fetch: async () => {
                    throw new Error('Unknown member')
                }
            }
        }
        members.set(id, { id, guild, roles: { cache: roles }, voice })
        const currentTrack = { requesterId: 'other', playbackSource: 'soundcloud' }
        let pauses = 0
        let shuffles = 0
        let volume = 80
        const client = {
            isReady: () => true,
            guilds: { cache: new Map([[guildId, guild]]) },
            musicSessions: new MusicSessionManager(),
            musicManager: {
                isCurrent: () => true,
                getPlayer: async () => ({
                    guildId,
                    voiceChannelId: 'vc',
                    volume,
                    currentTrack,
                    playing: true,
                    queue: [{}, {}],
                    position: 123
                }),
                shuffle: async () => {
                    shuffles++
                },
                setVolume: async (_: string, value: number) => {
                    volume = value
                },
                pause: async () => {
                    pauses++
                }
            }
        } as unknown as PaperClient
        const server = new ApiServer(client)
        const app = (server as unknown as { fastify: FastifyInstance }).fastify
        const secret = process.env.PAPER_API_SECRET
        const findOne = MusicDB.findOne
        const update = MusicDB.findOneAndUpdate
        const writes: number[] = []
        const settings = {
            volume: 80,
            DJModeEnabled: true,
            DJRoleID: 'dj',
            DJPermissionMode: 'strict'
        }
        const headers = { authorization: 'Bearer test', 'x-discord-id': id }
        const base = `/api/guilds/${guildId}/music`
        const pause = () => app.inject({ method: 'POST', url: base + '/pause', headers })
        try {
            process.env.PAPER_API_SECRET = 'test'
            MusicDB.findOneAndUpdate = (async (
                filter: unknown,
                change: { $set: { volume: number } }
            ) => {
                assert.deepEqual(filter, { GuildID: guildId })
                settings.volume = change.$set.volume
                writes.push(settings.volume)
                return settings
            }) as unknown as typeof update
            MusicDB.findOne = (async () => settings) as unknown as typeof findOne
            assert.equal((await app.inject('/health')).statusCode, 200)
            assert.equal((await app.inject('/api/bot-status')).statusCode, 401)
            assert.equal(
                (await app.inject({ url: '/api/guilds/bad/music/queue', headers })).statusCode,
                400
            )
            const outsider = { ...headers, 'x-discord-id': '345678901234567890' }
            assert.equal(
                (await app.inject({ url: base + '/queue', headers: outsider })).statusCode,
                403
            )
            const queue = (await app.inject({ url: base + '/queue', headers })).json()
            assert.equal(queue.canControl, false)
            assert.equal(queue.currentTrack.playbackSource, 'soundcloud')
            assert.equal(queue.position, 123)
            assert.equal((await pause()).statusCode, 403)
            assert.equal(pauses, 0)
            roles.add('dj')
            assert.equal((await pause()).statusCode, 200)
            roles.clear()
            currentTrack.requesterId = id
            assert.equal((await pause()).statusCode, 200)
            const control = (action: string, value?: number) =>
                app.inject({
                    method: 'POST',
                    url: base + '/control',
                    headers,
                    payload: { action, value }
                })
            const setVolume = (value: number) =>
                app.inject({
                    method: 'PUT',
                    url: base + '/volume',
                    headers,
                    payload: { volume: value }
                })
            assert.equal((await setVolume(70)).statusCode, 200)
            assert.equal((await control('volume', 80)).statusCode, 403)
            assert.equal(volume, 70)
            assert.equal((await control('volume', 10)).statusCode, 200)
            assert.equal((await setVolume(0)).statusCode, 403)
            assert.equal(volume, 10)
            assert.deepEqual(writes, [70, 10])
            assert.equal((await MusicRepository.fetchGuildSettings(guildId)).volume, 10)
            assert.equal((await control('volume', 101)).statusCode, 400)
            const interaction = {
                guild,
                guildId,
                user: { id },
                deferReply: async () => {},
                editReply: async () => {},
                options: { getNumber: () => 45 }
            }
            await volumeCommand.execute(
                interaction as unknown as ChatInputCommandInteraction,
                client
            )
            await volumeUp.execute(interaction as unknown as ButtonInteraction, client)
            await volumeUp.execute(interaction as unknown as ButtonInteraction, client)
            interaction.options.getNumber = () => 55
            await volumeCommand.execute(
                interaction as unknown as ChatInputCommandInteraction,
                client
            )
            assert.equal(volume, 50)
            assert.equal((await setVolume(15)).statusCode, 200)
            await volumeDown.execute(interaction as unknown as ButtonInteraction, client)
            await volumeDown.execute(interaction as unknown as ButtonInteraction, client)
            assert.deepEqual(writes, [70, 10, 45, 50, 15, 10])
            assert.equal((await MusicRepository.fetchGuildSettings(guildId)).volume, volume)
            assert.equal(
                (await app.inject({ method: 'DELETE', url: base + '/queue', headers })).statusCode,
                403
            )

            const discord = {
                guild,
                guildId,
                user: { id },
                options: { getString: () => 'shuffle' },
                reply: async () => {}
            } as unknown as ChatInputCommandInteraction
            const checkBoth = async (allowed: boolean) => {
                const before = shuffles
                await settingsCommand.execute(discord, client)
                assert.equal(shuffles, before + Number(allowed))
                assert.equal((await control('shuffle')).statusCode, allowed ? 200 : 403)
                assert.equal(shuffles, before + 2 * Number(allowed))
            }
            await checkBoth(false)
            settings.DJPermissionMode = 'requester'
            await checkBoth(true)
            states.set('dj', {
                channelId: 'vc',
                member: { user: { bot: false }, roles: { cache: new Set(['dj']) } }
            })
            await checkBoth(false)
            states.clear()
            await checkBoth(true)
            currentTrack.requesterId = 'other'
            await checkBoth(false)
            settings.DJPermissionMode = 'everyone'
            await checkBoth(true)
            voice.channel.id = voice.channelId = 'other'
            await checkBoth(false)
            assert.equal((await app.inject({ url: base + '/queue', headers })).statusCode, 200)
            voice.channel.id = voice.channelId = 'vc'
            settings.DJModeEnabled = false
            assert.equal((await pause()).statusCode, 200)
            assert.equal(pauses, 3)
            for (let i = 4; i < 30; i++) assert.equal((await pause()).statusCode, 200)
            const limited = await pause()
            assert.equal(limited.statusCode, 429)
            assert.ok(limited.headers['retry-after'])
            assert.equal((await app.inject({ url: base + '/queue', headers })).statusCode, 200)
        } finally {
            MusicDB.findOneAndUpdate = update
            MusicDB.findOne = findOne
            if (secret === undefined) delete process.env.PAPER_API_SECRET
            else process.env.PAPER_API_SECRET = secret
            await server.close()
        }
    })
})
