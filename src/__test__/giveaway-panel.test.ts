import assert from 'node:assert/strict'
import { mock } from 'node:test'
import { MessageFlags, type ButtonInteraction } from 'discord.js'
import Giveaway from '@/Structures/Schemas/Giveaway.js'
import { giveawayPanel, updatePanel } from '@/Systems/GiveawayPanel.js'
import { claim } from '@/Systems/GiveawayLifecycle.js'
import { confirmDraw } from '@/Systems/GiveawayConfirmation.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'

describe('Discord Giveaway Components V2', () => {
    afterEach(() => mock.restoreAll())
    const endAt = new Date(1800000000000)
    const data = {
        messageId: 'original',
        hostedBy: 'host',
        prize: 'Prize',
        description: '@everyone',
        endAt,
        winnerCount: 1,
        participants: ['user']
    }
    it('publishes without pinging roles and keeps the join ID', () => {
        const card = giveawayPanel({ id: 'host' }, data.prize, data.description, 1, endAt, {
            requiredRoles: ['123']
        })
        assert.equal(card.flags, MessageFlags.IsComponentsV2)
        assert.deepEqual(card.allowedMentions.parse, [])
        const json = JSON.stringify(card)
        assert.match(json, /giveaway-join/)
        assert.match(json, /giveaway-status/)
        assert.match(json, /<@&123>/)
        assert.doesNotMatch(json, /giveaway-reroll/)
    })
    it('clears old embeds, freezes paused panels and removes cancelled actions', () => {
        const paused = updatePanel(new Giveaway({ ...data, state: 'PAUSED', remainingMs: 90000 }))
        assert.deepEqual(paused.embeds, [])
        assert.equal(paused.content, null)
        assert.match(JSON.stringify(paused), /剩餘 2 分鐘/)
        assert.match(JSON.stringify(paused), /"disabled":true/)
        assert.doesNotMatch(JSON.stringify(paused), /<t:/)
        assert.doesNotMatch(
            JSON.stringify(updatePanel(new Giveaway({ ...data, state: 'CANCELLED' }))),
            /custom_id/
        )
    })
    it('shows all 100 winners with no active controls or repeated description', () => {
        const winners = Array.from({ length: 100 }, (_, i) => String(i).padStart(20, '1'))
        const json = JSON.stringify(
            updatePanel(
                new Giveaway({ ...data, winners, state: 'DRAWING', description: 'x'.repeat(1500) }),
                'ENDED'
            )
        )
        for (const id of winners) assert.ok(json.includes('<@' + id + '>'))
        assert.match(json, /giveaway-reroll\/host/)
        assert.doesNotMatch(json, /giveaway-join|xxxxxxxx/)
        assert.doesNotMatch(
            JSON.stringify(updatePanel(new Giveaway({ ...data, participants: [] }), 'ENDED')),
            /reroll/
        )
    })
    it('requires an explicit confirmation on legacy reroll and rejects expired clicks', async () => {
        mock.method(Giveaway, 'findOne', async () => ({ ...data, updatedAt: new Date(123) }))
        let calls = 0
        const client = {
            giveawaysManager: {
                reroll: async () => {
                    calls++
                    return []
                }
            }
        } as unknown as PaperClient
        const interaction = {
            inCachedGuild: () => true,
            member: {
                id: 'host',
                permissions: { has: () => false },
                guild: { channels: { cache: new Map() } }
            },
            customId: 'giveaway-reroll/host',
            guildId: 'guild',
            user: { id: 'host' },
            message: { id: 'original', flags: { has: () => true }, createdTimestamp: 0 },
            deferReply: async () => {},
            deferUpdate: async () => {},
            editReply: async (payload: unknown) => JSON.stringify(payload)
        }
        const run = () => confirmDraw(interaction as unknown as ButtonInteraction, client, 'reroll')
        assert.match(String(await run()), /giveaway-reroll\/original\/123/)
        interaction.customId = 'giveaway-reroll/original/123'
        await run()
        assert.equal(calls, 0)
        interaction.message.createdTimestamp = Date.now()
        await run()
        assert.equal(calls, 1)
    })
    it('matches the confirmed revision in the atomic draw query', async () => {
        const update = mock.method(Giveaway, 'findOneAndUpdate', async () => null)
        await claim(
            'id',
            { guildId: 'guild', id: 'host', channels: ['c'], manager: false, revision: 123 },
            true
        )
        assert.deepEqual(
            (update.mock.calls[0]!.arguments as unknown as [{ updatedAt: Date }])[0].updatedAt,
            new Date(123)
        )
    })
})
