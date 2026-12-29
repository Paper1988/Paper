import assert from 'node:assert/strict'
import { mock } from 'node:test'
import Fastify from 'fastify'
import { ChannelType, PermissionsBitField, PermissionFlagsBits as P, type User } from 'discord.js'
import { announcement } from '@/Systems/Announcement.js'
import { registerAnnouncements } from '@/api/routes/announcements.js'
import { createRateLimiter } from '@/api/rateLimit.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import GuildConfig from '@/Structures/Schemas/GuildConfig.js'
import BlackListGuild from '@/Structures/Schemas/BlacklistGuild.js'
import BlackListUser from '@/Structures/Schemas/BlacklistUser.js'
import command from '@/Commands/Mod/announce.js'

const user = { tag: 'Paper', displayAvatarURL: () => 'https://example.org/avatar.png' } as User
const draft = { title: 'Event', description: 'Welcome', color: '#5865F2', footer: 'Paper' }
describe('Announcement editor', () => {
    it('allows opening the editor without publishing and keeps the command options', () => {
        const options = command.data!.toJSON().options!
        assert.ok(options.every((o) => !o.required))
        assert.ok(options.some((o) => o.name === 'description'))
    })
    it('limits embed text, URLs and mentions', () => {
        const payload = announcement(
            { ...draft, timestamp: true, image: 'https://example.org/art.png' },
            user
        )!
        assert.deepEqual(payload.allowedMentions.parse, [])
        assert.equal(payload.embeds[0]!.data.author!.name, user.tag)
        assert.ok(payload.embeds[0]!.data.timestamp)
        for (const invalid of [
            { title: ' ' },
            { description: ' ' },
            { color: 'red' },
            { image: 'file:///test' },
            { ping: '@role' },
            { description: 'x'.repeat(4000), footer: 'y'.repeat(2000) }
        ]) {
            assert.equal(announcement({ ...draft, ...invalid }, user), undefined)
        }
    })
    it('rechecks channel access and mentions before sending with a retry nonce', async () => {
        const guildId = '123456789012345678',
            id = '223456789012345678',
            channelId = '323456789012345678'
        const url = '/api/guilds/' + guildId + '/announcements'
        const headers = { 'x-discord-id': id }
        const permissions = new PermissionsBitField([
            P.ManageMessages,
            P.ViewChannel,
            P.SendMessages
        ])
        const bot = new PermissionsBitField([P.ViewChannel, P.SendMessages, P.EmbedLinks])
        const me = {}
        const send = mock.fn(async (_payload: unknown) => ({ id: '423456789012345678' }))
        const channel = {
            id: channelId,
            guildId,
            name: 'events',
            type: ChannelType.GuildAnnouncement,
            isThread: () => false,
            permissionsFor: (m: unknown) => (m === me ? bot : permissions),
            send
        }
        const members = new Map()
        const guild = {
            id: guildId,
            members: { me, cache: members, fetch: async () => members.get(id) },
            channels: { cache: new Map([[channelId, channel]]), fetch: async () => channel }
        }
        members.set(id, { id, user, guild })
        const client = {
            isReady: () => true,
            guilds: { cache: new Map([[guildId, guild]]) }
        } as unknown as PaperClient
        const app = Fastify()
        registerAnnouncements(app, client, createRateLimiter())
        const mocks = [
            mock.method(GuildConfig, 'exists', async () => null),
            mock.method(BlackListGuild, 'exists', async () => null),
            mock.method(BlackListUser, 'exists', async () => null),
            mock.method(GuildConfig, 'findOne', () => ({
                select: () => ({ lean: async () => null })
            }))
        ]
        try {
            assert.equal((await app.inject({ url })).statusCode, 401)
            const list = await app.inject({ url, headers })
            assert.deepEqual(list.json().channels, [
                { id: channelId, name: 'events', canPing: false }
            ])
            const requestId = 'abcde12345abcde12345'
            const post = () =>
                app.inject({
                    url,
                    method: 'POST',
                    headers,
                    payload: { ...draft, channelId, requestId, ping: '@here' }
                })
            assert.equal((await post()).statusCode, 403)
            permissions.add(P.MentionEveryone)
            assert.equal((await post()).statusCode, 403)
            bot.add(P.MentionEveryone)
            permissions.remove(P.ManageMessages)
            assert.equal((await post()).statusCode, 403)
            assert.equal(send.mock.callCount(), 0)
            permissions.add(P.ManageMessages)
            assert.equal((await post()).statusCode, 200)
            assert.equal(send.mock.callCount(), 1)
            assert.equal((send.mock.calls[0]!.arguments[0] as { nonce: string }).nonce, requestId)
        } finally {
            for (const m of mocks) m.mock.restore()
            await app.close()
        }
    })
})
