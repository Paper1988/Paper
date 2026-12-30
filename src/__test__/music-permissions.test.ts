import assert from 'node:assert/strict'
import {
    Collection,
    MessageFlags,
    PermissionFlagsBits,
    type ButtonInteraction,
    type ChatInputCommandInteraction,
    type StringSelectMenuInteraction,
    type GuildMember
} from 'discord.js'
import MusicDB from '@/Structures/Schemas/MusicDB.js'
import {
    denial,
    musicPermissions,
    authorizeMusic,
    volumeButtonTarget
} from '@/Systems/Music/MusicPermissions.js'
import type { MusicPlayerSnapshot } from '@/Systems/Music/types.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import related from '@/Buttons/Music/related.js'
import { MusicSessionManager } from '@/Systems/Music/MusicSessionManager.js'
import play from '@/Commands/System/Music/play.js'
import changeSource from '@/Menus/Music/changeSource.js'
import { cacheSetJsonWithTTL, cacheDel } from '@/libs/utils/redis.js'
import djPermission from '@/Commands/System/Music/djPermission.js'
import djMode from '@/Commands/System/Music/djMode.js'
import djBind from '@/Commands/System/Music/djBind.js'
import djCreate from '@/Commands/System/Music/djCreate.js'
import djUnbind from '@/Commands/System/Music/djUnbind.js'

function fixture() {
    const roles = new Set<string>()
    const voice = { channel: { id: 'a' } as { id: string } | null, channelId: 'a' }
    const states = new Collection<string, unknown>()
    const members = new Map<string, GuildMember>()
    const guild = {
        id: 'guild',
        roles: { cache: new Set(['dj']) },
        voiceStates: { cache: states },
        members: { cache: members, me: { voice: { channelId: 'a' } } }
    }
    const member = {
        guild,
        id: 'user',
        voice,
        roles: { cache: roles },
        permissions: { has: () => true }
    } as unknown as GuildMember
    members.set(member.id, member)
    const player = {
        currentTrack: { requesterId: 'user' },
        voiceChannelId: 'a',
        volume: 50
    } as MusicPlayerSnapshot
    const check = (mode?: string, role: string | null = 'dj', enabled = true) =>
        musicPermissions(member, player, {
            DJModeEnabled: enabled,
            DJRoleID: role,
            DJPermissionMode: mode
        })
    return { voice, guild, states, roles, player, check }
}

describe('Music permissions', () => {
    it('applies requester defaults to existing guilds and recalculates after each track', () => {
        const { check, player } = fixture()
        assert.equal(new MusicDB().DJPermissionMode, 'requester')
        assert.equal(new MusicDB().volume, 50)
        assert.equal(check().player, true)
        assert.deepEqual(check('strict'), { enqueue: true, track: true, player: false })
        player.currentTrack!.requesterId = 'other'
        assert.deepEqual(check(), { enqueue: true, track: false, player: false })
        assert.equal(check('everyone').player, true)
        player.currentTrack = null
        assert.equal(check('requester').player, false)
    })

    it('revokes temporary grants immediately when a DJ enters, and restores them on departure', () => {
        const { check, states, roles } = fixture()
        const dj = {
            channelId: 'b',
            member: { user: { bot: false }, roles: { cache: new Set(['dj']) } }
        }
        states.set('dj', dj)
        for (const mode of ['requester', 'everyone']) {
            assert.equal(check(mode).player, true)
            dj.channelId = 'a'
            assert.deepEqual(check(mode), { enqueue: true, track: true, player: false })
            dj.channelId = 'b'
        }
        roles.add('dj')
        assert.equal(check('strict').player, true)
        roles.clear()
        states.set('unknown', { channelId: 'a', member: null })
        assert.equal(check('everyone').player, false)
    })

    it('requires co-presence for every mutation, including DJs, requesters and disabled mode', () => {
        const { check, voice, roles, player } = fixture()
        player.currentTrack!.requesterId = 'other'
        assert.equal(check('strict', null, false).player, true)
        roles.add('dj')
        player.currentTrack!.requesterId = 'user'
        for (const channel of [{ id: 'b' }, null]) {
            voice.channel = channel
            for (const enabled of [true, false]) {
                const permissions = check('everyone', 'dj', enabled)
                const access = { permissions, player, channelId: channel?.id }
                assert.equal(denial(access, 'read'), undefined)
                for (const scope of ['enqueue', 'track', 'player', 'volume'] as const) {
                    assert.ok(denial(access, scope, 40))
                }
            }
        }
    })

    it('never activates fallback for missing or deleted roles, even for an administrator', () => {
        const { check, guild, roles } = fixture()
        roles.add('dj')
        guild.roles.cache.clear()
        for (const role of ['dj', null]) {
            for (const mode of ['everyone', 'requester', 'strict']) {
                assert.deepEqual(check(mode, role), { enqueue: true, track: true, player: false })
            }
        }
    })

    it('steps toward button boundaries without reversing direction or changing direct limits', () => {
        for (const [current, up, down] of [
            [0, 10, 0],
            [5, 15, 5],
            [10, 20, 10],
            [15, 25, 10],
            [40, 50, 30],
            [45, 50, 35],
            [50, 50, 40],
            [55, 55, 45],
            [80, 80, 70]
        ] as const) {
            assert.equal(volumeButtonTarget(current, false, 'up'), up)
            assert.equal(volumeButtonTarget(current, false, 'down'), down)
        }
        assert.equal(volumeButtonTarget(95, true, 'up'), 100)
        assert.equal(volumeButtonTarget(5, true, 'down'), 0)
        assert.equal(volumeButtonTarget(50, true, 'up'), 60)
    })

    it('allows ordinary reductions above 50 and enforces both volume ranges', () => {
        const { player, check, roles } = fixture()
        const allowed = (from: number, to: number) => {
            player.volume = from
            return !denial({ player, permissions: check('strict'), channelId: 'a' }, 'volume', to)
        }
        for (const [from, to] of [
            [80, 70],
            [70, 50],
            [40, 50],
            [50, 10],
            [0, 10]
        ] as const) {
            assert.ok(allowed(from, to))
        }
        for (const [from, to] of [
            [50, 60],
            [70, 80],
            [10, 0],
            [70, 70],
            [20, 9],
            [50, 51]
        ] as const) {
            assert.ok(!allowed(from, to))
        }
        roles.add('dj')
        for (const value of [0, 100]) assert.ok(allowed(50, value))
        for (const value of [-1, 101, NaN, Infinity]) assert.ok(!allowed(50, value))
    })

    it('rechecks voice membership after an asynchronous player lookup', async () => {
        const { player, guild, voice } = fixture()
        const client = {
            musicManager: {
                getPlayer: async () => {
                    voice.channel = null
                    return player
                }
            }
        } as unknown as PaperClient
        const interaction = {
            guild,
            user: { id: 'user' },
            reply: async () => {}
        } as unknown as ChatInputCommandInteraction
        const find = MusicDB.findOne
        try {
            MusicDB.findOne = (async () => ({ DJRoleID: 'dj' })) as unknown as typeof find
            assert.equal(await authorizeMusic(interaction, client, 'track'), null)
        } finally {
            MusicDB.findOne = find
        }
    })

    it('enqueues for ordinary members but rechecks skip after the DJ returns during enqueue', async () => {
        const { player, guild, states, voice } = fixture()
        Object.assign(voice.channel!, { joinable: true })
        Object.assign(player, { guildId: guild.id, playing: true, playbackId: Symbol() })
        player.currentTrack!.requesterId = 'other'
        const calls: string[] = []
        const client = {
            musicSessions: new MusicSessionManager(),
            musicManager: {
                getPlayer: async () => player,
                getOrCreatePlayer: async () => player,
                search: async () => ({ loadType: 'track', tracks: [{}] }),
                enqueue: async () => {
                    calls.push('enqueue')
                    states.set('dj', {
                        channelId: 'a',
                        member: { user: { bot: false }, roles: { cache: new Set(['dj']) } }
                    })
                },
                skip: async () => calls.push('skip')
            }
        } as unknown as PaperClient
        let skip = true
        const interaction = {
            guild,
            guildId: guild.id,
            member: guild.members.cache.get('user'),
            user: { id: 'user' },
            channel: { id: 'text' },
            deferred: true,
            ephemeral: true,
            deferReply: async ({ flags }: { flags: number }) =>
                assert.equal(flags, MessageFlags.Ephemeral),
            deleteReply: async () => {},
            editReply: async (data: object) => {
                const payload = JSON.parse(JSON.stringify(data))
                assert.equal(payload.flags, MessageFlags.IsComponentsV2)
                calls.push(payload.components[0].components[0].content)
            },
            options: { getString: () => 'song', getBoolean: () => skip }
        } as unknown as ChatInputCommandInteraction
        const find = MusicDB.findOne
        try {
            MusicDB.findOne = (async () => ({
                DJRoleID: 'dj',
                DJPermissionMode: 'everyone'
            })) as unknown as typeof find
            await play.execute(interaction, client)
            assert.match(calls[0]!, /正在搜尋歌曲/)
            assert.equal(calls[1], 'enqueue')
            assert.match(calls[2]!, /DJ/)
            calls.length = 0
            skip = false
            await play.execute(interaction, client)
            assert.match(calls[0]!, /正在搜尋歌曲/)
            assert.deepEqual(calls.slice(1), ['enqueue'])
        } finally {
            MusicDB.findOne = find
        }
    })

    it('previews related tracks without enqueueing and rechecks voice on explicit add', async () => {
        const { guild, player, voice } = fixture()
        const channel = voice.channel
        Object.assign(player, { guildId: guild.id, queue: [], playbackId: Symbol('first') })
        const track = {
            identifier: 'other',
            encoded: 'other',
            duration: 1000,
            title: 'Song',
            uri: 'https://example.org/song',
            requesterId: 'user'
        }
        const writes: unknown[] = []
        const client = {
            musicSessions: new MusicSessionManager(),
            musicManager: {
                getPlayer: async () => player,
                isCurrent: () => true,
                search: async () => ({ tracks: [track] }),
                enqueue: async (_: string, tracks: unknown[]) => writes.push(tracks)
            }
        } as unknown as PaperClient
        client.musicSessions.begin(guild.id, Symbol(), player.playbackId)
        client.musicSessions.setControllerMessageId(guild.id, 'panel')
        const previews: string[] = []
        const messages: string[] = []
        const interaction = {
            guild,
            guildId: guild.id,
            message: { id: 'panel' },
            customId: 'related',
            isStringSelectMenu: () => false,
            isModalSubmit: () => false,
            user: { id: 'user' },
            deferred: true,
            deferReply: async () => {},
            deferUpdate: async () => {},
            editReply: async ({ content, components }) => {
                if (content) messages.push(content)
                if (components?.length) {
                    const card = components[0].toJSON()
                    for (const item of card.components) {
                        if (item.content) messages.push(item.content)
                        for (const control of item.components ?? []) {
                            if (control.custom_id?.startsWith('music:all:')) {
                                previews.push(control.custom_id)
                            }
                        }
                    }
                }
            }
        } as unknown as ButtonInteraction
        const add = (customId: string) =>
            related.execute({ ...interaction, customId } as ButtonInteraction, client)
        try {
            await related.execute(interaction, client)
            voice.channel = null
            await related.execute(interaction, client)
            assert.equal(previews.length, 2)
            assert.equal(writes.length, 0)
            await add(previews[0]!)
            assert.match(messages.at(-1)!, /語音頻道/)
            voice.channel = channel
            await Promise.all([1, 2].map(() => add(previews[0]!)))
            assert.deepEqual(writes, [[track]])
            Object.assign(player, { playbackId: Symbol('second') })
            await add(previews[1]!)
            assert.match(messages.at(-1)!, /已變更/)
            assert.equal(writes.length, 1)
        } finally {
            client.musicSessions.cleanupAll()
        }
    })

    it('rejects a stale source menu for another playback of an identical song', async () => {
        const { player, guild } = fixture()
        Object.assign(player, { playbackId: Symbol('second') })
        Object.assign(player.currentTrack!, { identifier: 'same', uri: 'same' })
        const calls: string[] = []
        const client = {
            musicManager: {
                getPlayer: async () => player,
                replaceTrack: async () => {
                    calls.push('replace')
                    return true
                }
            }
        } as unknown as PaperClient
        const interaction = {
            guild,
            user: { id: 'user' },
            values: ['0'],
            message: { flags: { has: () => true } },
            editReply: async (payload: { flags: number }) =>
                assert.equal(payload.flags, MessageFlags.IsComponentsV2),
            deferred: true,
            deferUpdate: async () => {},
            followUp: async (data: object) => {
                const payload = JSON.parse(JSON.stringify(data))
                assert.ok(payload.flags.includes(MessageFlags.Ephemeral))
                calls.push(payload.components[0].components[0].content)
            }
        } as unknown as StringSelectMenuInteraction
        const find = MusicDB.findOne
        const key = 'music:source:user:permission-test'
        try {
            MusicDB.findOne = (async () => null) as unknown as typeof find
            for (const playbackKey of ['first', 'second']) {
                await cacheSetJsonWithTTL(
                    key,
                    {
                        guildId: guild.id,
                        userId: 'user',
                        playbackKey,
                        currentIdentifier: 'same',
                        currentUri: 'same',
                        candidates: [
                            { identifier: 'candidate', encoded: 'encoded', sourceName: 'youtube' }
                        ]
                    },
                    60
                )
                await changeSource.execute(interaction, client, ['permission-test'])
            }
            assert.match(calls[0]!, /播放狀態已變更/)
            assert.equal(calls[1], 'replace')
        } finally {
            MusicDB.findOne = find
            await cacheDel(key)
        }
    })

    it('rejects Manage Roles alone on every settings command and permits administrators to set a valid mode', async () => {
        const update = MusicDB.findOneAndUpdate
        const writes: unknown[] = []
        let admin = false
        let mode = 'everyone'
        let replies = 0
        const interaction = {
            guild: { id: 'guild', ownerId: 'owner' },
            user: { id: 'member' },
            memberPermissions: {
                has: (bit: bigint) => admin || bit === PermissionFlagsBits.ManageRoles
            },
            options: { getString: () => mode },
            editReply: async (payload: { flags: number }) =>
                assert.equal(payload.flags, MessageFlags.IsComponentsV2),
            reply: async () => {
                replies++
            }
        } as unknown as ChatInputCommandInteraction
        try {
            MusicDB.findOneAndUpdate = (async (_: unknown, change: unknown) =>
                writes.push(change)) as unknown as typeof update
            for (const command of [djPermission, djMode, djBind, djCreate, djUnbind]) {
                await command.execute({ ...interaction } as ChatInputCommandInteraction)
            }
            assert.equal(replies, 5)
            assert.equal(writes.length, 0)
            admin = true
            await djPermission.execute({ ...interaction } as ChatInputCommandInteraction)
            mode = 'invalid'
            await djPermission.execute({ ...interaction } as ChatInputCommandInteraction)
            assert.deepEqual(writes, [{ $set: { DJPermissionMode: 'everyone' } }])
        } finally {
            MusicDB.findOneAndUpdate = update
        }
    })
})
