import type { LocaleFormat, LocaleReview } from '../docs/utils/i18nCatalog'
import { describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'
import targetFixture from '../docs/assets/i18n/it.json?raw'
import sourceFixture from '../docs/assets/yaml/example.yaml?raw'
import { approveMessage, compareLocales, editMessage, exportLocale, maxLocaleBytes, parseLocale, reviewed } from '../docs/utils/i18nCatalog'
import { messageIssue, suggestMessage } from '../docs/utils/i18nMessages'

const compare = (source = sourceFixture, target = targetFixture, format: LocaleFormat = 'json') => compareLocales(
    { code: 'en', text: source, format: 'yaml' },
    { code: 'it', text: target, format },
)
const row = (review: LocaleReview, label: string) => review.rows.find(entry => entry.label === label)!
const accept = (review: LocaleReview, label: string, value: string) => {
    const entry = row(review, label)
    editMessage(entry, value)
    approveMessage(entry)
}

describe('local locale catalog', () => {
    it('compares paths, not flattened strings, and preserves metadata and extra target keys', () => {
        const source = `"a.b": flat\na:\n  b: nested\n  "0": number\nlist: [first, second]\nempty: empty\nother: text\nflag: false`
        const target = '{"a.b":"piatto","a":{"b":"nested"},"list":["primo"],"empty":"","other":false,"flag":true,"old":"old","v":1,"blank":null}'
        const review = compare(source, target)
        expect(row(review, '["a.b"]').status).toBe('existing')
        expect(row(review, 'a.b').status).toBe('identical')
        expect(row(review, 'list[1]').status).toBe('missing')
        expect(row(review, 'empty').status).toBe('missing')
        expect(row(review, 'other').status).toBe('conflict')
        expect(row(review, 'old').status).toBe('extra')
        expect(() => accept(review, 'other', 'changed')).toThrow()
        expect(() => accept(review, 'old', 'changed')).toThrow()
        accept(review, 'a.b', 'annidato')
        accept(review, 'a.0', 'numero')
        accept(review, 'list[1]', 'secondo')
        const output = JSON.parse(exportLocale(review, 'json', 'merged'))
        expect(output).toEqual({ ...JSON.parse(target), a: { b: 'annidato', 0: 'numero' }, list: ['primo', 'secondo'] })
        expect(review.target.toJS()).toEqual(JSON.parse(target))
    })

    it('does not silently change negative zero in untouched target metadata', () => {
        const review = compare('open: Open', '{"keep":[-0,{"nested":-0}],"zero":0}')
        accept(review, 'open', 'Apri')
        expect(() => exportLocale(review, 'json', 'merged')).toThrow('YAML')
        expect(JSON.parse(exportLocale(review, 'json', 'changes'))).toEqual({ open: 'Apri' })
        const yaml = parseLocale(exportLocale(review, 'yaml', 'merged'), 'yaml').document.toJS()
        expect(yaml.keep[0]).toBe(-0)
        expect(yaml.keep[1].nested).toBe(-0)
        expect(yaml.zero).toBe(0)
    })

    it('bounds whitespace-only targets before substituting an empty catalog', () => {
        expect(() => compare('open: Open', ' '.repeat(maxLocaleBytes + 1))).toThrow('Target: Each file')
        expect(compare('open: Open', ' \n ').rows[0].status).toBe('missing')
    })

    it('never applies drafts or implicitly accepts a previous approval', () => {
        const review = compare()
        const greeting = row(review, 'account.greeting')
        expect(greeting.status).toBe('mismatch')
        expect(() => approveMessage(greeting)).toThrow()
        expect(() => exportLocale(review, 'json', 'changes')).toThrow('Approve')
        accept(review, 'account.greeting', 'Ciao, {name}!')
        editMessage(row(review, 'cart.checkout'), 'Vai alla cassa')
        expect(JSON.parse(exportLocale(review, 'json', 'changes'))).toEqual({ account: { greeting: 'Ciao, {name}!' } })
        expect(JSON.parse(exportLocale(review, 'json', 'merged')).cart.checkout).toBeUndefined()
        editMessage(greeting, 'Salve, {name}!')
        expect(reviewed(greeting)).toBe(false)
        editMessage(greeting, 'Ciao, {name}!')
        expect(reviewed(greeting)).toBe(false)
        expect(() => exportLocale(review, 'yaml', 'merged')).toThrow('Approve')
    })

    it('preserves YAML comments, text types, line breaks and literal numeric keys on round trip', () => {
        const review = compare('intro: hello\nheader: title\n"001": number', '# Existing\nintro: original # Keep\nuntouched: true\n', 'yaml')
        accept(review, 'intro', 'true')
        accept(review, 'header', 'Prima riga\nSeconda riga\n')
        accept(review, '001', '001')
        const yaml = exportLocale(review, 'yaml', 'merged')
        expect(yaml).toContain('# Existing')
        expect(yaml).toContain('# Keep')
        expect(parseLocale(yaml, 'yaml').document.toJS()).toEqual({ 'intro': 'true', 'header': 'Prima riga\nSeconda riga\n', '001': '001', 'untouched': true })
    })

    it('refuses sparse edits and mismatched containers rather than changing indexes or types', () => {
        const review = compare('a: [{x: first}, {x: second}]\nb: { c: item }', '{"b":[1,2]}')
        expect(row(review, 'b.c').status).toBe('conflict')
        accept(review, 'a[1].x', 'secondo')
        expect(() => exportLocale(review, 'yaml', 'changes')).toThrow('skip')
        expect(() => exportLocale(review, 'json', 'merged')).toThrow('skip')
        accept(review, 'a[0].x', 'primo')
        expect(JSON.parse(exportLocale(review, 'json', 'changes'))).toEqual({ a: [{ x: 'primo' }, { x: 'secondo' }] })
    })

    it('points to the merged locale when an earlier array item is unchanged', () => {
        const review = compare('steps: [Open, Close]', '{"steps":["Apri"]}')
        accept(review, 'steps[1]', 'Chiudi')
        expect(() => exportLocale(review, 'json', 'changes')).toThrow('Updated target locale')
        expect(JSON.parse(exportLocale(review, 'json', 'merged'))).toEqual({ steps: ['Apri', 'Chiudi'] })
    })

    it('verifies a merged YAML catalog larger than either input without relaxing import limits', () => {
        const target = JSON.stringify({ keep: Array.from({ length: 2998 }).fill('saved') })
        const review = compare('open: Open', target)
        accept(review, 'open', 'Apri')
        const merged = exportLocale(review, 'yaml', 'merged')
        expect(merged).toContain('open: Apri')
        expect(() => parseLocale(merged, 'yaml')).toThrow('3,000')
    })

    it('checks expanded JSON exports even when formatting alone exceeds the input byte limit', () => {
        const target = JSON.stringify({ extra: 'x'.repeat(maxLocaleBytes - 30) })
        const review = compare('open: Open', target)
        accept(review, 'open', 'Apri')
        const merged = exportLocale(review, 'json', 'merged')
        expect(JSON.parse(merged)).toEqual({ ...JSON.parse(target), open: 'Apri' })
        expect(() => parseLocale(merged, 'json')).toThrow('256 KiB')
    })

    it('accepts a blank target, UTF-8 BOM, and strict JSON but not duplicate keys or YAML in a JSON input', () => {
        const review = compareLocales({ code: 'en', format: 'json', text: '﻿{"open":"Open"}' }, { code: 'it', format: 'json', text: '' })
        expect(review.rows[0].status).toBe('missing')
        for (const invalid of ['key: text', '{"a":1,}', '{"a":"first","a":"second"}', '{"a":1,"\\u0061":2}', '[]', '{"__proto__":{"polluted":true}}']) {
            expect(() => parseLocale(invalid, 'json')).toThrow()
        }
        expect(Object.hasOwn({}, 'polluted')).toBe(false)
    })

    it.each(['a: 1\na: 2', 'a: &x [text]\nb: *x', 'a: !custom text', 'a: [', 'a: .inf', 'x: t\n---\nx: t', 'a: {prototype: {x: example}}', 'a: {constructor: bad}', '<<: {secret: true}', '7: seven', 'a: 9007199254740993'])('rejects invalid or unsupported YAML: %s', (input) => {
        expect(() => parseLocale(input, 'yaml')).toThrow()
    })

    it('enforces input, depth, node and message bounds', () => {
        expect(() => parseLocale(`key: ${'é'.repeat(maxLocaleBytes / 2)}`, 'yaml')).toThrow('256 KiB')
        expect(() => parseLocale(`x: ${'['.repeat(25)}0${']'.repeat(25)}`, 'yaml')).toThrow('24 levels')
        expect(() => parseLocale(`${'x'.repeat(600)}:\n  ${'y'.repeat(600)}: hello`, 'yaml')).toThrow('1,024')
        expect(() => parseLocale(JSON.stringify({ items: Array.from({ length: 3000 }).fill('ok') }), 'json')).toThrow('3,000')
        expect(row(compare(`key: ${'a'.repeat(4097)}`, ''), 'key').status).toBe('invalid')
    })
})

describe('vue I18n message safety', () => {
    it('only submits text spans to the model and keeps whitespace, links, literal pipes and plural branches', async () => {
        const translate = vi.fn(async (text: string) => text.toUpperCase())
        const source = ` Welcome {name}! | Read @.lower:labels.home {'|'} {0} times `
        expect(await suggestMessage(source, translate, new AbortController().signal)).toBe(` WELCOME {name}! | READ @.lower:labels.home {'|'} {0} TIMES `)
        expect(translate.mock.calls.map(([text]) => text)).toEqual(['Welcome', 'Read', 'times'])
    })

    it('keeps multiline boundaries, indentation and tabs outside the translated spans', async () => {
        const source = '  Hello {name}!\r\n\tOpen the menu.\n\nSave.\n'
        const output = await suggestMessage(source, async text => text.toUpperCase(), new AbortController().signal)
        expect(output).toBe('  HELLO {name}!\r\n\tOPEN THE MENU.\n\nSAVE.\n')
    })

    it('protects the full email across Vue literal boundaries, including aliases and adjacent punctuation', async () => {
        const source = `Contact us at help{'@'}example.org, or try shop.eu+team{ '@' }orders.example.com.`
        const translate = vi.fn(async (text: string) => text.toUpperCase())
        const result = await suggestMessage(source, translate, new AbortController().signal)
        expect(translate.mock.calls.map(([text]) => text)).toEqual(['Contact us at', ', or try'])
        expect(result).toBe(`CONTACT US AT help{'@'}example.org, OR TRY shop.eu+team{ '@' }orders.example.com.`)
        expect(messageIssue(source, result.replace('help', 'aiuto'))).toContain('email')
        expect(messageIssue(source, result.replace('orders.', 'ordini.'))).toContain('email')
        expect(messageIssue(source, `Contact us at help{'@'}example.org.`)).not.toBe('')
    })

    it.each([
        `o'connor{'@'}example.org`,
        `https://docs.example.org/o'connor?q=example`,
        'https://example.com東京/path',
        `support-{tenant}{'@'}example.org`,
        `help{'@'}{tenant}.example.org`,
        `name+shop{'\\u0040'}example.net`,
        'help\\@example.org',
        'docs.example.org/help?q=hello#title',
        'https://example.org/manual_(guide)',
        `mailto:sales{'@'}example.org`,
        'AC/771',
    ])('keeps %s intact when translating the surrounding text', async (value) => {
        const source = `👋 See ${value} now.`
        const translate = vi.fn(async (text: string) => text.toUpperCase())
        expect(await suggestMessage(source, translate, new AbortController().signal)).toBe(`👋 SEE ${value} NOW.`)
        expect(translate.mock.calls.map(([text]) => text)).toEqual(['👋 See', 'now.'])
        expect(messageIssue(source, source.replace(value, value.toLowerCase() === value ? value.toUpperCase() : value.toLowerCase()))).not.toBe('')
    })

    it('keeps URL queries, fragments, interpolation, inline code and identifiers out of model requests', async () => {
        const url = 'https://docs.example.org/{locale}/setup?key=A%20B&lang=en#demo'
        const source = `Read (${url}), run \`pnpm install\` and check AX-204, USB_H42 or account.settings.`
        const translate = vi.fn(async (text: string) => text.toUpperCase())
        const draft = await suggestMessage(source, translate, new AbortController().signal)
        expect(draft).toBe(`READ (${url}), RUN \`pnpm install\` AND CHECK AX-204, USB_H42 OR account.settings.`)
        expect(translate.mock.calls.map(([text]) => text)).toEqual(['Read (', '), run', 'and check', 'or'])
        for (const part of ['setup', 'lang=en', '#demo', 'pnpm', 'AX-204', 'USB_H42', 'account.settings']) {
            expect(messageIssue(source, draft.replace(part, 'changed'))).not.toBe('')
        }
        expect(messageIssue('Visit www.example.org.', 'Vai a www.example.org!')).toBe('')
        expect(messageIssue('Visit www.example.org.', 'Vai a www.example.net!')).not.toBe('')
    })

    it('compares protected values per plural form with multiplicity and permits reordering within a form', async () => {
        const email = `info{'@'}example.org`
        const link = 'https://example.org/a'
        const source = `${email} or ${link} | ${email} and ${email}`
        expect(messageIssue(source, `${link} o ${email} | ${email} e ${email}`)).toBe('')
        expect(messageIssue(source, `${email} o ${email} | ${link} e ${email}`)).toContain('form 1')
        expect(messageIssue(source, `${link} o ${email} | ${email}`)).not.toBe('')
        const translate = vi.fn()
        expect(await suggestMessage(`${email} | ${link}`, translate, new AbortController().signal)).toBe(`${email} | ${link}`)
        expect(translate).not.toHaveBeenCalled()
        await expect(suggestMessage('Hello', async () => 'See https://example.org', new AbortController().signal)).rejects.toThrow('URL')
    })

    it('does not approve or export a translated mailbox even if the literal separator survives', () => {
        const review = compare()
        const email = row(review, 'support.email')
        const wrong = `Contattaci a aiuto{'@'}example.org`
        editMessage(email, wrong)
        expect(email.issue).toContain('email')
        expect(() => approveMessage(email)).toThrow()
        email.approved = wrong
        expect(() => exportLocale(review, 'json', 'changes')).toThrow('Invalid approved message')
    })

    it('protects backslash escapes recognized as text by Vue I18n', async () => {
        const source = String.raw`Left \| right \{value\} and \@ then \\`
        const translate = vi.fn(async (text: string) => text.toUpperCase())
        const result = await suggestMessage(source, translate, new AbortController().signal)
        expect(translate.mock.calls.map(([text]) => text)).toEqual(['Left', 'right', 'value', 'and', 'then'])
        expect(result).toBe(String.raw`LEFT \| RIGHT \{VALUE\} AND \@ THEN \\`)
        expect(messageIssue(source, 'Only plain text')).not.toBe('')
    })

    it('requires manual editing for printf widths and precision, not URL escapes', async () => {
        const translate = vi.fn(async (text: string) => text.toUpperCase())
        const signal = new AbortController().signal
        await expect(suggestMessage('Amount: %1$.2f', translate, signal)).rejects.toThrow('printf')
        await expect(suggestMessage('Total: %02d', translate, signal)).rejects.toThrow('printf')
        expect(translate).not.toHaveBeenCalled()
        expect(messageIssue('Amount: %1$.2f', 'Importo: %2$.2f')).not.toBe('')
        const url = 'https://example.org/a%20file'
        expect(await suggestMessage(`Open ${url}`, translate, signal)).toBe(`OPEN ${url}`)
    })

    it('checks printf order across URL boundaries without counting encoded bytes', () => {
        const url = 'https://example.org/a%20file?id=%s'
        const source = `Open ${url} for %d minutes`
        const swapped = `%d minuti: apri ${url}`
        expect(messageIssue(source, swapped)).toContain('printf')
        expect(messageIssue(source, `Apri ${url} per %d minuti`)).toBe('')
        expect(messageIssue('example.org/?id=%s %d', '%d example.org/?id=%s')).toContain('printf')
        const review = compare(`open: ${source}`, '')
        const entry = row(review, 'open')
        editMessage(entry, swapped)
        expect(() => approveMessage(entry)).toThrow()
        entry.approved = swapped
        expect(() => exportLocale(review, 'json', 'changes')).toThrow('Invalid approved message')
    })

    it('preserves punctuation inside quoted URL paths and ignores punctuation outside', async () => {
        for (const [open, close] of ['""', '\'\'', '«»', '“”']) {
            const url = `${open}https://example.org/topic!${close}`
            const source = `Read ${url} now`
            expect(messageIssue(source, `Leggi ${url.replace('!', '')} ora`)).toContain('URL')
            expect(messageIssue(source, `Leggi ${url}.`)).toBe('')
            expect(await suggestMessage(source, async text => text.replace('!', '').toUpperCase(), new AbortController().signal)).toContain(url)
        }
        expect(messageIssue('Visit www.example.org.', 'Vai a www.example.org!')).toBe('')
    })

    it('allows localized abbreviations, decimals, units and ordinals without unlocking technical names', async () => {
        expect(messageIssue('e.g. 1.5 GB, 2nd, 24h or 10GB', 'ad es. 1,5 GB, 2°, 24 ore o 10 GB')).toBe('')
        const source = 'Set apiKey for UserProfile with --force and --dry-run.'
        const translate = vi.fn(async (text: string) => text.toUpperCase())
        expect(await suggestMessage(source, translate, new AbortController().signal)).toBe('SET apiKey FOR UserProfile WITH --force AND --dry-run.')
        expect(translate.mock.calls.map(([text]) => text)).toEqual(['Set', 'for', 'with', 'and'])
        for (const token of ['apiKey', 'UserProfile', '--force', '--dry-run']) {
            expect(messageIssue(source, source.replace(token, 'other'))).not.toBe('')
        }
    })

    it('distinguishes quote delimiters and adjacent CJK prose from a mailbox or a URL', () => {
        const email = `info{'@'}example.org`
        const url = 'https://example.org'
        expect(messageIssue(`Write to '${email}'`, `Scrivi a «${email}»`)).toBe('')
        expect(messageIssue(`Use ${email}`, `${email}まで`)).toBe('')
        expect(messageIssue(`Read '${url}'`, `Consulta «${url}»`)).toBe('')
        expect(messageIssue(`Read ${url}`, `${url}をご覧ください。`)).toBe('')
        expect(messageIssue(`Read ${url}/東京`, `Read ${url}/大阪`)).not.toBe('')
        expect(messageIssue(`Write to o'connor{'@'}example.org`, `Write to d'connor{'@'}example.org`)).not.toBe('')
    })

    it('compares exact token counts even when Unicode values collate equally', () => {
        const composed = '`café`'
        const decomposed = '`café`'
        const source = `${composed} ${decomposed} ${composed}`
        expect(messageIssue(source, `${decomposed} ${composed} ${composed}`)).toBe('')
        expect(messageIssue(source, `${decomposed} ${composed} ${decomposed}`)).toContain('code')
        expect(messageIssue('{a} {b} {a}', '{b} {a} {b}')).toContain('placeholders')
    })

    it('allows only explicitly numbered printf arguments to be reordered', () => {
        expect(messageIssue('%1$s sent %2$s', '%2$s wurde von %1$s gesendet')).toBe('')
        expect(messageIssue('%1$s sent %2$s', '%1$s wurde von %1$s gesendet')).not.toBe('')
        expect(messageIssue('%s sent %d', '%d von %s')).not.toBe('')
        expect(messageIssue('%2$+#08.3f %1$s %%', '%% %1$s %2$+#08.3f')).toBe('')
        expect(messageIssue('%2$+#08.3f %1$s %%', '%% %1$s %2$+#08.2f')).not.toBe('')
        expect(messageIssue('%*.*f %s', '%s %*.*f')).not.toBe('')
    })

    it('validates placeholder multiplicity per form while allowing reorder within a branch', () => {
        expect(messageIssue('{name} {0} {name}', '{0} {name} {name}')).toBe('')
        expect(messageIssue('{name} {name}', '{name}')).not.toBe('')
        expect(messageIssue('One | Many {count}', 'Uno {count} | Molti')).not.toBe('')
        expect(messageIssue('None | One | Many', 'Uno | Molti')).toContain('plural')
        expect(messageIssue(`Click @:action {'|'}`, `Premi @:other {'|'}`)).not.toBe('')
        expect(messageIssue('Click {user}', 'Premi {user')).not.toBe('')
        expect(messageIssue('<b>Hi</b>', '<script>Salut</script>')).not.toBe('')
        expect(messageIssue('Hello %s', 'Ciao')).not.toBe('')
    })

    it('rejects injected tokens and stops between segments when cancelled', async () => {
        const controller = new AbortController()
        await expect(suggestMessage('Hello', async () => 'Ciao {other}', controller.signal)).rejects.toThrow('placeholders')
        const translate = vi.fn(async () => {
            controller.abort()
            return 'test'
        })
        await expect(suggestMessage('One | Many', translate, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
        expect(translate).toHaveBeenCalledOnce()
    })

    it.each(['yaml', 'json'] as const)('runs the reviewed %s catalog in the Vue I18n runtime', (format) => {
        const review = compare()
        accept(review, 'account.greeting', 'Ciao, {name}!')
        accept(review, 'cart.items', 'Nessun articolo | Un articolo | {count} articoli')
        accept(review, 'navigation.back', 'Torna a @:navigation.home')
        accept(review, 'support.email', `Scrivici a help{'@'}example.org`)
        const text = exportLocale(review, format, 'merged')
        const i18n = createI18n({ legacy: false, locale: 'it' })
        try {
            i18n.global.setLocaleMessage('it', parseLocale(text, format).document.toJS())
            const { t } = i18n.global
            expect(t('account.greeting', { name: 'Ada' })).toBe('Ciao, Ada!')
            expect(t('cart.items', 0)).toBe('Nessun articolo')
            expect(t('cart.items', 1)).toBe('Un articolo')
            expect(t('cart.items', 4)).toBe('4 articoli')
            expect(t('cart.subtotal', ['€10'])).toBe('Subtotale: €10')
            expect(t('navigation.back')).toBe('Torna a Pagina iniziale')
            expect(t('support.email')).toBe('Scrivici a help@example.org')
            expect(t('legacy.help')).toBe('Aiuto')
        }
        finally {
            i18n.dispose()
        }
    })
})
