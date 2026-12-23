import assert from 'node:assert/strict'
import process from 'node:process'
import { createGlossary, LanguageDetector, resolveTranslationPair, Translator } from '@volverjs/ai/node'

const modelPath = process.argv[2]
assert(modelPath, 'Pass the root of a pinned local model mirror')
const detector = new LanguageDetector()
const cases = [
    { model: 'Xenova/opus-mt-it-en', text: 'Il viaggio in treno è stato molto piacevole.', from: 'it', to: 'en', expected: /train|trip/i, day: 'Martedì', translatedDay: 'Tuesday' },
    { model: 'Xenova/opus-mt-en-it', text: 'Good morning, how are you?', from: 'en', to: 'it', expected: /buongiorno|buon giorno/i, day: 'Tuesday', translatedDay: 'Martedì' },
]
try {
    for (const { model, text, from, to, expected, day, translatedDay } of cases) {
        const translator = new Translator({ model, modelPath, maxPending: 2 })
        try {
            const predictions = (await detector.detect(text)).output
            assert.deepEqual(resolveTranslationPair(predictions, { to, model }), { from, to })
            await assert.rejects(translator.translate('OK', { from: detector }), /Uncertain/)
            await assert.rejects(translator.translate(text, { from: to, to: from }), RangeError)
            assert.equal((await translator.translate(day)).output, translatedDay)
            assert.equal(translator.ready, false)
            await Promise.all([translator.init(), translator.init()])
            const first = await translator.translate(text, { from: detector, to })
            assert.match(first.output, expected)
            const hello = from === 'it' ? 'Buongiorno!' : 'Hello!'
            const greeting = (await translator.translate(hello)).output
            const lines = await translator.translate(`  ${hello}\r\n\r\n${text}  `)
            assert.equal(lines.output, `  ${greeting}\r\n\r\n${first.output}  `)
            const composite = await translator.translate(`${text}\nVRAPP\n${text}`, { glossary: createGlossary({ VRAPP: 'V-App' }) })
            assert.equal(composite.output, `${first.output}\nV-App\n${first.output}`)
            assert.notEqual(first.key, composite.key)
            await assert.rejects(translator.translate('hello '.repeat(610)), { code: 'ERR_AI_TOKEN_LIMIT' })
            assert(translator.ready)
            const abort = new AbortController()
            const pending = translator.translate(text.repeat(8), { signal: abort.signal })
            const queued = translator.translate(text)
            await assert.rejects(translator.translate(text), { code: 'ERR_AI_BUSY' })
            abort.abort()
            await assert.rejects(pending, { name: 'AbortError' })
            assert.equal((await queued).output, first.output)
            assert.equal((await translator.translate(text, { from, to })).output, first.output)
            console.log(`PASS: ${model} CPU, detection, glossary, token limit, abort and FIFO recovery`)
        }
        finally {
            await translator.terminate()
        }
        assert(!detector.terminated)
    }
}
finally {
    await detector.terminate()
}
