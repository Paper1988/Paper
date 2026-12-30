import assert from 'node:assert/strict'
import { mock } from 'node:test'
import type { Guild } from 'discord.js'
import Giveaway from '@/Structures/Schemas/Giveaway.js'
import {
    archiveFinished,
    chronology,
    event,
    insights,
    pageProfiles
} from '@/Systems/GiveawayInsights.js'
describe('Giveaway insights', () => {
    afterEach(() => mock.restoreAll())
    it('restricts totals to visible host channels and returns empty metrics', async () => {
        const aggregate = mock.method(Giveaway, 'aggregate', async () => [])
        const stats = await insights({
            id: 'host',
            guildId: 'g',
            manager: false,
            channels: ['allowed']
        })
        assert.equal(stats.completed, 0)
        assert.equal(stats.allEntries, 0)
        const [pipeline] = aggregate.mock.calls[0]!.arguments as any[]
        assert.deepEqual(pipeline[0].$match, {
            guildId: 'g',
            hostedBy: 'host',
            channelId: { $in: ['allowed'] }
        })
        assert.deepEqual(pipeline[1].$group.allWins.$sum.$cond[1].$ifNull[0], '$archiveWins')
    })
    it('compacts finished activities once and retains counts without individual IDs', async () => {
        const update = mock.method(Giveaway.collection as any, 'updateMany', async () => ({}))
        mock.method(Giveaway, 'deleteMany', async () => ({}))
        await archiveFinished(new Date())
        const [match, pipeline] = update.mock.calls[0]!.arguments as any[]
        assert.deepEqual(match.archived, { $ne: true })
        assert.deepEqual(match.resultPending, { $ne: true })
        const projection = pipeline[0].$project
        assert.equal(projection.channelId, 1)
        assert.equal(projection.hostedBy, 1)
        assert.equal(projection.archived.$literal, true)
        for (const field of [
            'participants',
            'winners',
            'timeline',
            'description',
            'rounds',
            'messageId'
        ]) {
            assert.equal(field in projection, false)
        }
        assert.ok(projection.archiveWins && projection.archiveEntries && projection.archiveRerolls)
    })
    it('combines scheduled posts, actions, draws and rerolls without mutating source', () => {
        const g = new Giveaway({
            planId: 'plan',
            hostedBy: 'host',
            startAt: new Date(1),
            timeline: [{ kind: 'pause', actor: 'a', at: new Date(2) }],
            rounds: [
                { id: 'one', at: new Date(3), actor: 'scheduler', winners: ['a'] },
                { id: 'two', at: new Date(4), actor: 'b', winners: ['c'] }
            ]
        })
        assert.deepEqual(
            chronology(g).map((item) => item.kind),
            ['reroll', 'draw', 'pause', 'scheduled']
        )
        assert.equal(g.timeline?.length, 1)
        assert.equal(event('edit', 'u').timeline.$slice, -200)
    })
    it('batches member lookup and falls back to ID-only data', async () => {
        const ids = ['123456789012345678', '123456789012345679']
        const cache = new Map()
        const fetch = mock.fn(async ({ user }: { user: string[] }) => {
            cache.set(user[0], { displayName: 'Test', displayAvatarURL: () => 'avatar' })
        })
        const people = await pageProfiles({ members: { cache, fetch } } as unknown as Guild, ids)
        assert.equal(fetch.mock.callCount(), 1)
        assert.deepEqual(people[ids[0]!], { name: 'Test', avatar: 'avatar' })
        assert.equal(people[ids[1]!]!.name, null)
    })
})
