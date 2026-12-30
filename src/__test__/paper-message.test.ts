import assert from 'node:assert/strict'
import { ComponentType, EmbedBuilder, MessageFlags, type RepliableInteraction } from 'discord.js'
import { paperCard, paperEdit, paperMessage } from '@/Systems/UI/PaperMessage.js'
import { PaperFeedback } from '@/Systems/UI/PaperFeedback.js'
import { confirmationRow } from '@/Systems/UI/PaperConfirmation.js'
import { pagination } from '@/Systems/UI/PaperPagination.js'
import { paperColors, icons, type Tone } from '@/Systems/UI/PaperTheme.js'
import { sendPrivate } from '@/Systems/UI/PaperInteraction.js'
import emojis from '@/libs/emoji/emoji.js'

describe('Paper Message System V3', () => {
    for (const tone of Object.keys(paperColors) as Tone[]) {
        it('renders ' + tone + ' using the shared theme', () => {
            const card = paperCard('測試', tone)
            const json = card.components[0]!.toJSON()
            assert.equal(json.type, ComponentType.Container)
            assert.equal(json.accent_color ?? null, paperColors[tone])
            assert.equal(card.flags, MessageFlags.IsComponentsV2)
            assert.deepEqual(card.allowedMentions.parse, [])
            if (icons[tone]) assert.ok(JSON.stringify(json).includes(icons[tone]))
        })
    }
    it('preserves existing emoji and suppresses repeated icons', () => {
        const data = JSON.stringify(PaperFeedback.warning(emojis.warning + ' | 請再試一次'))
        assert.equal(data.split(emojis.warning).length, 2)
        assert.ok(JSON.stringify(PaperFeedback.loading('載入中')).includes(emojis.discord_loading))
    })
    it('keeps rows, media, fields and ephemeral flags while removing legacy payloads', () => {
        const row = confirmationRow('ok', 'back', '確認')
        const source = {
            content: '預覽',
            flags: MessageFlags.Ephemeral,
            components: [row],
            embeds: [
                new EmbedBuilder()
                    .setTitle('標題')
                    .addFields({ name: '欄位', value: '內文' })
                    .setImage('https://example.com/test.png')
            ]
        }
        const sent = paperMessage(source, 'confirmation')
        assert.equal(sent.flags, MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral)
        assert.equal('content' in sent, false)
        assert.equal('embeds' in sent, false)
        assert.equal(sent.components[1], row)
        const encoded = JSON.stringify(sent)
        for (const text of ['預覽', '標題', '欄位', '內文', 'https://example.com/test.png']) {
            assert.ok(encoded.includes(text))
        }
        const edited = paperEdit(source, 'info')
        assert.equal(edited.flags, MessageFlags.IsComponentsV2)
        assert.equal(edited.content, null)
        assert.deepEqual(edited.embeds, [])
    })
    it('keeps confirmation IDs and refresh controls distinct at page boundaries', () => {
        const row = confirmationRow('end:123', 'cancel:123', '結束')
        assert.deepEqual(
            row.toJSON().components.map((b) => ('custom_id' in b ? b.custom_id : null)),
            ['end:123', 'cancel:123']
        )
        for (const count of [1, 2, 5]) {
            const nav = pagination(0, count, (n) => 'page/' + n, 'page/0', true).toJSON().components
            assert.equal(new Set(nav.map((b) => ('custom_id' in b ? b.custom_id : null))).size, 3)
            assert.deepEqual(
                nav.map((b) => b.disabled),
                [true, false, count === 1]
            )
        }
    })
    it('never overwrites a public controller or an already settled response', async () => {
        for (const [deferred, replied, ephemeral, expected] of [
            [false, false, false, 'reply'],
            [true, false, true, 'edit'],
            [true, false, null, 'follow'],
            [true, true, true, 'follow']
        ] as const) {
            const calls: string[] = []
            const mock = {
                deferred,
                replied,
                ephemeral,
                reply: () => calls.push('reply'),
                editReply: () => calls.push('edit'),
                followUp: () => calls.push('follow')
            }
            await sendPrivate(mock as unknown as RepliableInteraction, PaperFeedback.error('拒絕'))
            assert.deepEqual(calls, [expected])
        }
    })
    it('bounds long text without leaving a broken surrogate', () => {
        const text = paperCard('🎵'.repeat(4000)).components[0]!.toJSON().components[0]!
        assert.ok(
            'content' in text &&
                text.content.length <= 4000 &&
                !/[\uD800-\uDBFF]…$/.test(text.content)
        )
    })
})

describe('Discord V2 delivery', () => {
    it('handles autocomplete separately and never falls back to the public channel', async () => {
        const { reportError } = await import('@/Systems/UI/PaperError.js')
        const actions: string[] = []
        for (const autocomplete of [true, false]) {
            const i = {
                isAutocomplete: () => autocomplete,
                isRepliable: () => true,
                responded: false,
                respond: (items: unknown[]) => {
                    assert.deepEqual(items, [])
                    actions.push('empty')
                },
                reply: ({ flags }: { flags: number[] }) => {
                    assert.ok(flags.includes(MessageFlags.Ephemeral))
                    actions.push('private')
                },
                channel: { send: () => actions.push('public') }
            }
            await reportError(i as unknown as Parameters<typeof reportError>[0], '沒有權限')
        }
        assert.deepEqual(actions, ['empty', 'private'])
    })
    it('keeps giveaway mentions restricted to named winners', () => {
        const users = ['123456789012345678']
        const payload = paperMessage(
            {
                content: '恭喜 <@123456789012345678>',
                allowedMentions: { parse: [], users, repliedUser: false }
            },
            'success'
        )
        assert.deepEqual(payload.allowedMentions, { parse: [], users, repliedUser: false })
    })
})
