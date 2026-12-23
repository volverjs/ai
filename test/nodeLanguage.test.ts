// @vitest-environment node
import { eld } from 'eld/extrasmall'
import { afterEach, expect, it, vi } from 'vitest'
import { LanguageDetector, resolveSourceLanguage, resolveTranslationPair, Translator } from '../src/node/index'

const italian = 'Il viaggio in treno è stato molto piacevole.'
const english = 'Good morning, how are you?'
const model = 'Xenova/opus-mt-it-en'

afterEach(() => vi.restoreAllMocks())

it('detects locally with lazy initialization and reports uncertainty rather than guessing', async () => {
    const detector = new LanguageDetector()
    expect(detector.ready).toBe(false)
    const [a, b] = await Promise.all([detector.detect(italian), detector.detect(english)])
    expect(detector.ready).toBe(true)
    expect(detector.provider).toBe('local')
    expect(a.key).not.toBe(b.key)
    expect(a.status).toBe('result')
    expect(resolveTranslationPair(a.output, { model, to: 'en' })).toEqual({ from: 'it', to: 'en' })
    expect(resolveSourceLanguage(b.output)).toBe('en')
    expect((await detector.detect('OK')).output).toEqual([])
    await expect(detector.detect('  \n')).rejects.toThrow(TypeError)
    await expect(detector.detect(1 as never)).rejects.toThrow(TypeError)
    await detector.terminate()
    expect(detector.ready).toBe(false)
    expect(detector.terminated).toBe(true)
    await expect(detector.init()).rejects.toMatchObject({ name: 'InvalidStateError' })
    await expect(detector.detect(english)).rejects.toMatchObject({ name: 'InvalidStateError' })
})

it('scores a bounded sample and does not expose a failed detection or its cause', async () => {
    const detector = new LanguageDetector({ provider: 'local' })
    const detect = vi.spyOn(eld, 'detect').mockImplementationOnce(() => {
        throw new Error('private input', { cause: 'private cause' })
    })
    const text = italian.repeat(40)
    await expect(detector.detect(`   ${text}`)).rejects.toThrow(/^Language detection failed$/)
    expect(detect).toHaveBeenCalledExactlyOnceWith(text.slice(0, 1000))
    expect((await detector.detect(italian)).output[0].detectedLanguage).toBe('it')
    await detector.terminate()
})

it('isolates an aborted initialization and never reopens a terminated detector', async () => {
    const detector = new LanguageDetector()
    const abort = new AbortController()
    const a = detector.detect(english, { signal: abort.signal })
    const b = detector.init()
    abort.abort()
    await expect(a).rejects.toMatchObject({ name: 'AbortError' })
    await expect(b).resolves.toEqual({ status: 'ready' })
    await expect(detector.detect(english, { signal: abort.signal })).rejects.toMatchObject({ name: 'AbortError' })
    const late = detector.detect(italian)
    await detector.terminate()
    await expect(late).rejects.toMatchObject({ name: 'InvalidStateError' })
    await detector.terminate()
    expect(detector.ready).toBe(false)
})

it('applies the same calendar and application glossary rules without initializing OPUS', async () => {
    const glossary = { 'Cod. articolo': 'Item code', 'Martedì': 'Tue' }
    const t = new Translator({ model, glossary })
    glossary.Martedì = 'mutated'
    expect((await t.translate('Martedì')).output).toBe('Tue')
    expect((await t.translate('Cod. articolo AX-204')).output).toBe('Item code AX-204')
    expect((await t.translate('Martedì 09:00', { glossary: {} })).output).toBe('Tuesday 09:00')
    expect((await t.translate('LUNEDÌ 12:45', { from: 'it-IT', to: 'en-US' })).output).toBe('MONDAY 12:45')
    const result = await t.translate('Martedì', { glossary: { Martedì: 'Tuesday' } })
    expect(result.output).toBe('Tuesday')
    expect((await t.translate('Martedì')).output).toBe('Tue')
    expect(t.ready).toBe(false)
    await t.terminate()
    await expect(t.translate('Martedì')).rejects.toMatchObject({ name: 'InvalidStateError' })
})

it('refuses weak, unsupported or mismatched sources even for glossary-only requests', async () => {
    const detector = new LanguageDetector()
    const t = new Translator({ model, glossary: { [english]: 'other', OK: 'ok' } })
    await expect(t.translate('OK', { from: detector })).rejects.toThrow('Uncertain')
    await expect(t.translate(english, { from: detector })).rejects.toThrow('Language pair')
    await expect(t.translate(italian, { from: 'fr', to: 'en' })).rejects.toThrow('Language pair')
    await expect(t.translate('Martedì', { to: 'fr' })).rejects.toThrow('Language pair')
    expect(t.ready).toBe(false)
    await detector.terminate()
    await expect(t.translate(italian, { from: detector })).rejects.toMatchObject({ name: 'InvalidStateError' })
    await t.terminate()
})
