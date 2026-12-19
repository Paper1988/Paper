import assert from 'node:assert/strict'
import { mock } from 'node:test'
import { Collection, type GuildMember } from 'discord.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import MusicDB from '@/Structures/Schemas/MusicDB.js'
import { changeVolume } from '@/Systems/Music/MusicVolume.js'
import { MusicSessionManager } from '@/Systems/Music/MusicSessionManager.js'
import { MusicRepository } from '@/Systems/Music/MusicRepository.js'

describe('Serialized music volume changes', () => {
    const find = MusicDB.findOne
    const save = MusicRepository.saveVolume
    afterEach(() => {
        MusicDB.findOne = find
        MusicRepository.saveVolume = save
    })

    function fixture() {
        const states = new Collection<string, unknown>()
        const members = new Map<string, GuildMember>()
        const guild = {
            id: 'guild',
            members: { cache: members },
            roles: { cache: new Set(['dj']) },
            voiceStates: { cache: states }
        }
        const member = {
            guild,
            id: 'listener',
            voice: { channel: { id: 'voice' }, channelId: 'voice' },
            roles: { cache: new Set() }
        } as unknown as GuildMember
        members.set(member.id, member)
        const settings = { DJRoleID: 'dj', DJPermissionMode: 'everyone', volume: 50 }
        const player = {
            playbackId: Symbol(),
            voiceChannelId: 'voice',
            volume: 50,
            currentTrack: { requesterId: 'other' }
        }
        const writes: number[] = []
        const changes: number[] = []
        MusicDB.findOne = (async () => settings) as unknown as typeof find
        MusicRepository.saveVolume = async (_, value) => {
            writes.push(value)
            settings.volume = value
        }
        const manager = {
            getPlayer: async () => ({ ...player }),
            isCurrent: (snapshot: typeof player) => snapshot.playbackId === player.playbackId,
            setVolume: async (_: string, value: number) => {
                changes.push(value)
                player.volume = value
            }
        }
        const sessions = new MusicSessionManager()
        const client = { musicSessions: sessions, musicManager: manager } as unknown as PaperClient
        return {
            manager,
            settings,
            sessions,
            player,
            writes,
            changes,
            states,
            change: (value: number | 'up') => changeVolume(client, member, value)
        }
    }

    it('rolls back a temporary grant revoked while Lavalink is applying the change', async () => {
        const f = fixture()
        const set = f.manager.setVolume
        f.manager.setVolume = async (id, value) => {
            await set(id, value)
            f.states.set('dj', {
                channelId: 'voice',
                member: { roles: { cache: new Set(['dj']) } }
            })
        }
        assert.equal((await f.change(90)).ok, false)
        assert.deepEqual(f.changes, [90, 50])
        assert.deepEqual(f.writes, [])
    })

    it('does not persist or roll back onto a replacement playback', async () => {
        const f = fixture()
        const set = f.manager.setVolume
        f.manager.setVolume = async (id, value) => {
            await set(id, value)
            f.player.playbackId = Symbol()
        }
        assert.equal((await f.change(90)).ok, false)
        assert.deepEqual(f.changes, [90])
        assert.deepEqual(f.writes, [])
    })

    it('serializes delayed saves with subsequent button steps and the next track restore', async () => {
        const f = fixture()
        let release!: () => void
        const blocked = new Promise<void>((resolve) => {
            release = resolve
        })
        let enter!: () => void
        const entered = new Promise<void>((resolve) => {
            enter = resolve
        })
        const persist = MusicRepository.saveVolume
        MusicRepository.saveVolume = async (id, value) => {
            enter()
            await blocked
            await persist(id, value)
        }
        const first = f.change(60)
        await entered
        const second = f.change('up')
        const restore = f.sessions.runExclusive('guild', async () => {
            const next = await MusicRepository.fetchGuildSettings('guild')
            await f.manager.setVolume('guild', next.volume)
        })
        assert.deepEqual(f.changes, [60])
        release()
        assert.ok((await first).ok)
        assert.ok((await second).ok)
        await restore
        assert.deepEqual(f.changes, [60, 70, 70])
        assert.deepEqual(f.writes, [60, 70])
    })

    for (const failure of ['node', 'database']) {
        it(
            'restores volume and keeps the queue usable after a ' + failure + ' failure',
            async () => {
                const f = fixture()
                const log = mock.method(console, 'error', () => {})
                const set = f.manager.setVolume
                const persist = MusicRepository.saveVolume
                try {
                    if (failure === 'node') {
                        f.manager.setVolume = async (id, value) => {
                            await set(id, value)
                            if (value === 90) throw new Error('node rejected')
                        }
                    } else {
                        MusicRepository.saveVolume = async () => {
                            throw new Error('database unavailable')
                        }
                    }
                    assert.equal((await f.change(90)).ok, false)
                    assert.equal(f.player.volume, 50)
                    assert.equal(f.settings.volume, 50)
                    assert.deepEqual(f.writes, [])
                    MusicRepository.saveVolume = persist
                    assert.ok((await f.change(40)).ok)
                    assert.deepEqual(f.writes, [40])
                } finally {
                    log.mock.restore()
                }
            }
        )
    }
})
