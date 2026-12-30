import ts from 'typescript'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// Discord posts that intentionally preserve the author's format or audit history.
const exceptions = new Set([
    'Commands/General/feedback.ts:sch.send',
    'Buttons/Utilities/feedback.ts:interaction.update',
    'Commands/Mod/antiAlt/setup.ts:(guild!.channels.cache.get(LogsChannel!.id)! as TextChannel).send',
    'Structures/classes/PaperClient.ts:this.errorWebhook.send',
    'Events/Member/AntiAlt.ts:webhook.send',
    'Commands/Mod/modLog/setup.ts:(channel as TextChannel).send',
    'Systems/ModeratorLog.ts:(channel as TextChannel).send',
    'Systems/MusicEvents.ts:webhook.send',
    'Events/Client/ready.ts:webhook.send'
])
const methods = new Set(['reply', 'editReply', 'followUp', 'send', 'update', 'edit'])
let count = 0
for (const f of readdirSync('src', { recursive: true })) {
    if (!f.endsWith('.ts') || /^(api|__test__|typings)\//.test(f)) continue
    const tree = ts.createSourceFile(
        f,
        readFileSync(join('src', f), 'utf8'),
        ts.ScriptTarget.Latest,
        true
    )
    function check(n) {
        if (!ts.isCallExpression(n) || !ts.isPropertyAccessExpression(n.expression)) return
        const method = n.expression.name.text
        if (!methods.has(method) || n.arguments.length !== 1) return
        const receiver = n.expression.expression.getText(tree)
        const key = f + ':' + receiver + '.' + method
        const arg = n.arguments[0]
        if (exceptions.has(key)) return
        count++
        const fields = ts.isObjectLiteralExpression(arg)
            ? arg.properties.filter(ts.isPropertyAssignment)
            : []
        const shorthand =
            ts.isObjectLiteralExpression(arg) &&
            arg.properties.some(
                (p) =>
                    ts.isShorthandPropertyAssignment(p) &&
                    ['content', 'embeds'].includes(p.name.text)
            )
        const raw =
            shorthand ||
            fields.some((p) => {
                const k = p.name.getText(tree)
                if (k === 'content')
                    return !['null', "''", '""'].includes(p.initializer.getText(tree))
                if (k === 'embeds') return p.initializer.getText(tree) !== '[]'
                return false
            })
        const legacyRow =
            method === 'reply' &&
            fields.some((p) => p.name.getText(tree) === 'components') &&
            !arg.getText(tree).includes('IsComponentsV2') &&
            !arg.properties.some(ts.isSpreadAssignment)
        if (legacyRow || raw || ts.isStringLiteralLike(arg) || ts.isTemplateExpression(arg)) {
            const line = tree.getLineAndCharacterOfPosition(n.getStart()).line + 1
            console.error(
                f + '#' + line + '  ' + method + ' 請使用 PaperMessage 或專用的 V2 renderer'
            )
            process.exitCode = 1
        }
    }
    function walk(n) {
        check(n)
        ts.forEachChild(n, walk)
    }
    walk(tree)
}
console.log('檢查 Discord 訊息呼叫數', count)
