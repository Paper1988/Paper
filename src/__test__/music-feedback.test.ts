import { volumeIcon, actionNotice } from '@/Systems/Music/MusicPresentation.js'
import {
    legacyControls,
    expiredPrompt,
    claimMusicInteraction,
    terminalInteractionError,
    musicPreflight,
    isMusicInteraction
} from '@/Systems/Music/interactions/Lifecycle.js'
import assert from 'node:assert/strict'
import { mock } from 'node:test'
import { MessageFlags, type RepliableInteraction } from 'discord.js'
import { Logger } from '@/libs/utils/logger.js'
import emojis from '@/libs/emoji/emoji.js'
import { MusicFailure } from '@/Systems/Music/MusicOperation.js'
import {
    feedback,
    success,
    info,
    loading,
    deferMusic,
    showLoading,
    fromFailure,
    issue,
    problems,
    sendMusicError
} from '@/Systems/Music/MusicFeedback.js'

describe('MusicFeedback', () => {
    it('renders one V2 card with original custom emoji and no mentions', () => {
        for (const [problem, icon] of [
            [problems.idle, emojis.warning],
            [problems.time, emojis.warning],
            [problems.stale, emojis.clock],
            [problems.noResults, emojis.music],
            [issue('@everyone', 'permission'), emojis.xmark],
            [problems.failed, emojis.outage]
        ] as const) {
            const data = feedback(problem)
            assert.equal(data.flags, MessageFlags.IsComponentsV2)
            assert.deepEqual(data.allowedMentions.parse, [])
            assert.ok(!('content' in data || 'embeds' in data))
            const card = JSON.parse(JSON.stringify(data.components[0]))
            assert.equal(card.type, 17)
            assert.equal(card.components[0].content, icon + ' | ' + problem.message)
        }
    })

    for (const [name, state, expected] of [
        ['initial', {}, 'reply'],
        ['private defer', { deferred: true, ephemeral: true }, 'editReply'],
        ['public panel update', { deferred: true, ephemeral: null }, 'followUp'],
        ['already replied', { replied: true, ephemeral: false }, 'followUp']
    ] as const) {
        it('keeps errors private after ' + name, async () => {
            const calls: string[] = []
            const capture = (method: string) => (data: { flags: number | number[] }) => {
                calls.push(method)
                if (method === 'editReply') assert.equal(data.flags, MessageFlags.IsComponentsV2)
                else {
                    assert.deepEqual(data.flags, [
                        MessageFlags.IsComponentsV2,
                        MessageFlags.Ephemeral
                    ])
                }
            }
            const input = {
                ...state,
                reply: capture('reply'),
                editReply: capture('editReply'),
                followUp: capture('followUp')
            }
            await sendMusicError(input as unknown as RepliableInteraction, problems.stale)
            assert.deepEqual(calls, [expected])
        })
    }

    it('keeps internal exceptions out of user replies even for an unknown MusicFailure', () => {
        const log = mock.method(Logger, 'error', () => {})
        try {
            for (const e of [
                new Error('secret'),
                new MusicFailure('OTHER', 500, 'secret'),
                new MusicFailure('STALE_PLAYBACK', 409, 'secret')
            ]) {
                assert.ok(!JSON.stringify(feedback(fromFailure(e))).includes('secret'))
            }
            assert.equal(log.mock.callCount(), 2)
        } finally {
            log.mock.restore()
        }
    })
    it('recognizes commands, old controls and new forms without claiming giveaway interactions', () => {
        for (const id of [
            'music:level:p',
            'music:pick:token',
            'playlist-play:1',
            'addSong',
            'changeSource',
            'library:view:id',
            'giveaway:join'
        ]) {
            const i = { isChatInputCommand: () => false, customId: id }
            assert.equal(
                isMusicInteraction(i as unknown as RepliableInteraction),
                !id.startsWith('giveaway')
            )
        }
        for (const commandName of ['music', 'playlist', 'giveaway']) {
            const i = { isChatInputCommand: () => true, commandName }
            assert.equal(
                isMusicInteraction(i as unknown as RepliableInteraction),
                commandName !== 'giveaway'
            )
        }
    })
})

describe('Music interaction lifecycle', () => {
    it('uses distinct V2 styles without mentions', () => {
        const cards = [
            success('ok'),
            info('info'),
            loading('wait'),
            feedback(issue('warn')),
            feedback(issue('fail', 'service'))
        ]
        assert.equal(new Set(cards.map((c) => c.components[0]!.toJSON().accent_color)).size, 5)
        for (const card of cards) {
            assert.equal(card.flags, MessageFlags.IsComponentsV2)
            assert.deepEqual(card.allowedMentions.parse, [])
        }
        assert.ok(JSON.stringify(cards[0]).includes(emojis.correct))
        assert.ok(JSON.stringify(cards[2]).includes(emojis.discord_loading))
    })
    it('drops duplicate deliveries and expired IDs before dispatch', () => {
        const input = { id: 'music-dup', createdTimestamp: 500 }
        assert.ok(claimMusicInteraction(input, 501))
        assert.ok(!claimMusicInteraction({ ...input }, 502))
        assert.ok(!claimMusicInteraction({ ...input, id: 'old' }, 3500))
    })
    it('defers once, replacing private loading with a single error', async () => {
        const calls: string[] = []
        const i = {
            deferred: false,
            replied: false,
            ephemeral: true,
            createdTimestamp: Date.now(),
            deferReply: async () => {
                i.deferred = true
                calls.push('defer')
            },
            editReply: async (data: unknown) => {
                i.replied = true
                calls.push(JSON.stringify(data))
            }
        }
        const input = i as unknown as RepliableInteraction
        await deferMusic(input)
        await deferMusic(input)
        await showLoading(input, 'loading')
        await Promise.all([
            sendMusicError(input, problems.idle),
            sendMusicError(input, problems.failed)
        ])
        assert.equal(calls.length, 3)
        assert.equal(calls[0], 'defer')
        assert.match(calls[1]!, /loading/)
        assert.match(calls[2]!, /目前沒有播放/)
    })
    it('does not dispatch a component when a permission lookup stalls', async () => {
        let replies = 0
        const i = {
            createdTimestamp: Date.now() - 2250,
            reply: async () => {
                replies++
            }
        } as unknown as RepliableInteraction
        assert.equal(await musicPreflight(i, new Promise<boolean>(() => {})), false)
        assert.equal(replies, 1)
    })
    it('recognizes expired or acknowledged Discord callbacks', () => {
        for (const code of [10062, 40060, 10015, 50027]) {
            assert.ok(terminalInteractionError({ code }))
        }
        assert.ok(!terminalInteractionError({ code: 50013 }))
    })
})

describe('Shared music presentation and compatibility', () => {
    it('retains custom speaker icons and both stay-connected notices', () => {
        assert.equal(volumeIcon(0), emojis.speaker_mute)
        assert.equal(volumeIcon(49), emojis.speaker_low)
        assert.equal(volumeIcon(50), emojis.speaker)
        assert.match(actionNotice('stayConnected', true), /已開啟/)
        assert.match(actionNotice('stayConnected', false), /30 秒/)
    })
    it('identifies every supported old control and retires untokenized prompts privately', async () => {
        for (const id of legacyControls.keys()) {
            assert.ok(
                isMusicInteraction({
                    isChatInputCommand: () => false,
                    customId: id
                } as unknown as RepliableInteraction)
            )
        }
        let responses = 0
        await expiredPrompt('addSong').execute({
            reply: async (data: { flags: number[] }) => {
                assert.ok(data.flags.includes(MessageFlags.Ephemeral))
                assert.match(JSON.stringify(data), /過期/)
                responses++
            }
        } as unknown as RepliableInteraction)
        assert.equal(responses, 1)
    })
})
