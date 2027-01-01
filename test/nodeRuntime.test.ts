// @vitest-environment node
import type { Command, Reply } from '../src/node/protocol'
import { Buffer } from 'node:buffer'
import { EventEmitter, getEventListeners } from 'node:events'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { embeddingIdentity, models } from '../src/models'
import { verifiedDirectory } from '../src/node/assets'
import { Embedding, ImageEmbedding, LanguageDetector, MAX_AUDIO_BYTES, MAX_EMBEDDING_TEXT_BYTES, MAX_TRANSLATION_BYTES, Ocr, RemoveBackground, SemanticSearch, Transcription, Translator } from '../src/node/index'

const fork = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({ fork }))

const image = Buffer.from([255, 216, 255, 42])
const ready = { status: 'ready' } as const
const closed = { name: 'InvalidStateError' }
class Child extends EventEmitter {
    messages: Command[] = []
    ref = vi.fn()
    unref = vi.fn()
    kill = vi.fn(() => queueMicrotask(() => this.emit('close')))
    send = vi.fn((command: Command) => this.messages.push(command))
    reply(message: Reply) {
        this.emit('message', message)
    }

    finish(index: number) {
        const message = this.messages[index]
        if (message.action !== 'predict') {
            throw new Error('Expected a prediction')
        }
        this.reply({ key: message.key, status: 'result', output: Buffer.from([index]) })
    }
}

const english = 'Xenova/all-MiniLM-L6-v2'
const multilingual = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2'
const unit = () => new Float32Array(384).fill(1, 0, 1)
const childKey = (child: Child, index: number, action: 'embed' | 'translate' = 'embed') => {
    const request = child.messages[index]
    if (request.action !== action) {
        throw new Error(`Expected ${action} request`)
    }
    return request.key
}

const children: Child[] = []
beforeEach(() => {
    children.length = 0
    fork.mockReset().mockImplementation(() => {
        const child = new Child()
        children.push(child)
        return child
    })
})
afterEach(() => vi.useRealTimers())

it('disables ONNX POSIX telemetry before native initialization without changing the host environment', async () => {
    vi.stubEnv('ORT_DISABLE_TELEMETRY', '0')
    const encoder = new Embedding({ model: english })
    try {
        const init = encoder.init()
        const childEnv = fork.mock.calls[0][2].env
        children[0].reply(ready)
        await init
        expect(childEnv?.ORT_DISABLE_TELEMETRY).toBe('1')
        expect(process.env.ORT_DISABLE_TELEMETRY).toBe('0')
    }
    finally {
        vi.unstubAllEnvs()
        await encoder.terminate()
    }
})

it('starts CLIP towers independently, copies bytes at admission, rejects malformed replies and cancels per key', async () => {
    const encoder = new ImageEmbedding({ maxPending: 1, fit: 'contain', background: '#aA0033' })
    const bytes = Buffer.from(image)
    const controller = new AbortController()
    try {
        expect(children).toHaveLength(0)
        const photo = encoder.embedImage(bytes, { signal: controller.signal })
        bytes.fill(0)
        expect(children).toHaveLength(1)
        const [vision] = children
        expect(vision.messages[0]).toMatchObject({ model: 'clip-vision' })
        vision.reply(ready)
        expect(vision.messages[1]).toMatchObject({ action: 'visual', input: image, padding: '#aa0033' })
        controller.abort('stop')
        await expect(photo).rejects.toBe('stop')
        expect(vision.messages[2]).toMatchObject({ action: 'cancel' })
        await expect(encoder.embedImage(image)).rejects.toMatchObject({ code: 'ERR_AI_BUSY' })
        const text = encoder.embedText('red square')
        const language = children[1]
        expect(language.messages[0]).toMatchObject({ model: 'clip-text' })
        language.reply(ready)
        const command = language.messages[1]
        if (command.action !== 'visual') {
            throw new Error('Expected visual request')
        }
        language.reply({ status: 'result', key: command.key, output: unit() })
        await expect(text).rejects.toThrow('dimensions')
    }
    finally {
        await encoder.terminate()
    }
    expect(children.every(child => child.kill.mock.calls.length === 1)).toBe(true)
})

const whisper = 'Xenova/whisper-tiny'

it('distinguishes unsupported images from upload limits before starting either image engine', async () => {
    const reader = new Ocr({ language: 'en' })
    const remover = new RemoveBackground()
    const oversized = new Uint8Array(25 * 1024 * 1024 + 1)
    for (const run of [reader.recognize.bind(reader), remover.predict.bind(remover)]) {
        await expect(run(Buffer.from('<svg/>'))).rejects.toMatchObject({ name: 'TypeError', code: 'ERR_AI_IMAGE_INVALID' })
        await expect(run(new Uint8Array())).rejects.toMatchObject({ name: 'RangeError', code: 'ERR_AI_IMAGE_INVALID' })
        await expect(run(oversized)).rejects.toMatchObject({ name: 'RangeError', code: 'ERR_AI_IMAGE_LIMIT' })
    }
    await expect(remover.predictBatch([oversized]).next()).rejects.toMatchObject({ code: 'ERR_AI_IMAGE_LIMIT' })
    expect(fork).not.toHaveBeenCalled()
})

it('bounds media inputs, rejects paths and checks languages before starting either engine', async () => {
    expect(() => new Ocr({ language: 'fr' as never })).toThrow(RangeError)
    expect(() => new Transcription({ model: english as never })).toThrow(RangeError)
    const ocr = new Ocr({ language: 'en' })
    const speech = new Transcription({ model: whisper })
    for (const source of [null, 'file.wav', 'https://example.org/', image.subarray(0, 0), Buffer.from('fake'), new Uint8Array(MAX_AUDIO_BYTES + 1)]) {
        await expect(ocr.recognize(source as never)).rejects.toThrow()
        await expect(speech.transcribe(source as never, { language: 'it' })).rejects.toThrow()
    }
    for (const pcm of [new Float32Array(), new Float32Array(2), new Float32Array([Number.NaN]), new Float32Array([Infinity]), new Float32Array([2]), new Float32Array(4800001)]) {
        await expect(speech.transcribe(pcm, { language: 'en' })).rejects.toThrow()
    }
    await expect(speech.transcribe(new Float32Array([0.1, 2]), { language: 'en' })).rejects.toThrow('index 1')
    const pcm = new Float32Array([1])
    for (const language of ['', 'auto', 'und', 'zz']) {
        await expect(speech.transcribe(pcm, { language })).rejects.toThrow(RangeError)
    }
    await expect(ocr.recognize(image, { rotation: 45 as never })).rejects.toThrow(RangeError)
    await expect(ocr.recognize(image, { layout: 'unsupported' as never })).rejects.toThrow(RangeError)
    await expect(ocr.recognize(image, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
    await expect(speech.transcribe(pcm, { language: 'it', signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
    await Promise.all([speech.terminate(), ocr.terminate()])
    await expect(ocr.recognize(image)).rejects.toMatchObject(closed)
    await expect(speech.transcribe(pcm, { language: 'it' })).rejects.toMatchObject(closed)
    expect(fork).not.toHaveBeenCalled()
})

it('snapshots only the OCR input view and serializes layout and rotation per job', async () => {
    const reader = new Ocr({ language: 'it' })
    const bytes = Buffer.concat([Buffer.alloc(1), image, Buffer.alloc(8)])
    const options = { layout: 'line', rotation: 90 } as const
    const a = reader.recognize(bytes.subarray(1, 5), options)
    const b = reader.recognize(image)
    bytes.fill(0)
    const [child] = children
    expect(child.messages[0]).toMatchObject({ action: 'init', model: 'ocr:it' })
    child.reply(ready)
    const request = child.messages[1]
    expect(request).toMatchObject({ action: 'recognize', input: image, ...options })
    if (request.action !== 'recognize') {
        throw new Error('Expected OCR job')
    }
    const output = { language: 'it', rotation: 90, text: '', confidence: null, width: 20, height: 50, words: [] } as const
    child.reply({ status: 'result', key: request.key, output: { ...output, words: [] } })
    expect((await a).output).toEqual(output)
    expect(child.messages[2]).toMatchObject({ layout: 'block', rotation: 0 })
    await reader.terminate()
    await expect(b).rejects.toMatchObject(closed)
})

it('discards a failed OCR engine and starts the next explicit request on a fresh process', async () => {
    const reader = new Ocr({ language: 'it' })
    const results = Promise.allSettled([reader.recognize(image), reader.recognize(image)])
    children[0].reply(ready)
    children[0].reply({ status: 'error', message: 'OCR engine stopped' })
    expect(await results).toMatchObject([
        { status: 'rejected', reason: { message: 'OCR engine stopped' } },
        { status: 'rejected', reason: { code: 'ERR_AI_NOT_STARTED' } },
    ])
    expect(reader.ready).toBe(false)
    const next = reader.init()
    await Promise.resolve()
    children[1].reply(ready)
    await next
    expect(reader.ready).toBe(true)
    await reader.terminate()
})

it('keeps the active audio slot during cancellation and never transfers the caller’s PCM view', async () => {
    const speech = new Transcription({ model: whisper, maxPending: 2 })
    const source = new Float32Array([0.25, 0.5, 1, 0])
    const abort = new AbortController()
    const a = speech.transcribe(source.subarray(1, 3), { language: 'nb-NO', signal: abort.signal })
    const b = speech.transcribe(source, { language: 'it-IT' })
    expect(source.byteLength).toBe(16)
    source.fill(0)
    const [child] = children
    child.reply(ready)
    const first = child.messages[1]
    expect(first).toMatchObject({ action: 'transcribe', input: new Float32Array([0.5, 1]), language: 'no' })
    abort.abort()
    await expect(a).rejects.toMatchObject({ name: 'AbortError' })
    await expect(speech.transcribe(new Float32Array([0.5]), { language: 'en' })).rejects.toMatchObject({ code: 'ERR_AI_BUSY' })
    if (first.action !== 'transcribe') {
        throw new Error('Expected audio job')
    }
    child.reply({ status: 'error', key: first.key, message: 'cancelled' })
    const second = child.messages[3]
    if (second.action !== 'transcribe') {
        throw new Error('Expected queued audio')
    }
    expect(second.language).toBe('it')
    const output = { language: 'it', duration: 4 / 16000, text: '', segments: [] }
    child.reply({ status: 'result', key: second.key, output })
    expect((await b).output).toEqual(output)
    await speech.terminate()
})

const opus = 'Xenova/opus-mt-it-en'

it('bounds translation before worker admission and never selects a model from arbitrary input', async () => {
    for (const options of [{}, { model: english }, { model: '__proto__' }, { model: 'Xenova/nllb-200-distilled-600M' }, { model: opus, from: 'en' }, { model: opus, provider: 'auto' }, { model: opus, calendarGlossary: 'false' }]) {
        expect(() => new Translator(options as never)).toThrow()
    }
    const translator = new Translator({ model: opus })
    for (const input of ['', ' \t', null, 12, 'è'.repeat(MAX_TRANSLATION_BYTES / 2 + 1)]) {
        await expect(translator.translate(input as never)).rejects.toThrow()
    }
    const text = Array.from({ length: 17 }, (_, i) => `Testo ${i}`).join(' VRAPP ')
    await expect(translator.translate(text, { glossary: { VRAPP: 'retained' } })).rejects.toThrow('16 distinct')
    await expect(translator.translate('Martedì', { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
    expect(fork).not.toHaveBeenCalled()
    await translator.terminate()
})

it('uses one slot for all passages and keeps glossary text and repeated prose out of IPC', async () => {
    const translator = new Translator({ model: opus, maxPending: 2 })
    const options = { glossary: { VRAPP: 'First' } }
    const text = 'Testo VRAPP Altro VRAPP Testo'
    const a = translator.translate(text, options)
    options.glossary.VRAPP = 'Second'
    const b = translator.translate(text, options)
    options.glossary.VRAPP = 'Changed'
    await expect(translator.translate('Ancora')).rejects.toMatchObject({ code: 'ERR_AI_BUSY' })
    const [child] = children
    child.reply(ready)
    expect(child.messages).toHaveLength(2)
    const key = childKey(child, 1, 'translate')
    expect(child.messages[1]).toEqual({ action: 'translate', key, texts: ['Testo', 'Altro'] })
    child.reply({ status: 'result', key, output: ['Text', 'Other'] })
    child.reply({ status: 'result', key: childKey(child, 2, 'translate'), output: ['Copy', 'More'] })
    expect(await a).toEqual({ status: 'result', key, output: 'Text First Other First Text' })
    expect((await b).output).toBe('Copy Second More Second Copy')
    await translator.terminate()
})

it('translates one sentence at a time and preserves whitespace around lines and glossary spans', async () => {
    const translator = new Translator({ model: opus, glossary: { 'Cod. articolo': 'Item code' } })
    const pending = translator.translate('  Buongiorno!\r\n\r\nCod. articolo AX-204\nPartiamo.  Grazie!  ')
    const [child] = children
    child.reply(ready)
    const key = childKey(child, 1, 'translate')
    expect(child.messages[1]).toEqual({ action: 'translate', key, texts: ['Buongiorno!', 'Partiamo.', 'Grazie!'] })
    child.reply({ status: 'result', key, output: ['Hello!', 'We leave.', 'Thanks!'] })
    expect((await pending).output).toBe('  Hello!\r\n\r\nItem code AX-204\nWe leave.  Thanks!  ')
    await translator.terminate()
})

it('bounds concurrent detection and skips preflight when the translator is full', async () => {
    const detector = new LanguageDetector()
    const detect = vi.spyOn(detector, 'detect')
    const translator = new Translator({ model: opus, maxPending: 1 })
    const text = 'Il viaggio in treno è stato molto piacevole.'
    const first = translator.translate(text, { from: detector, glossary: { [text]: 'only' } })
    await expect(translator.translate(text, { from: detector })).rejects.toMatchObject({ code: 'ERR_AI_BUSY' })
    expect((await first).output).toBe('only')
    const pending = translator.translate(text)
    await expect(translator.translate(text, { from: detector })).rejects.toMatchObject({ code: 'ERR_AI_BUSY' })
    expect(detect).toHaveBeenCalledOnce()
    const [child] = children
    child.reply(ready)
    child.reply({ status: 'result', key: childKey(child, 1, 'translate'), output: ['train'] })
    await pending
    await Promise.all([translator.terminate(), detector.terminate()])
})

it('snapshots terms before detection and does not start inference after a cancelled detection', async () => {
    const detector = new LanguageDetector()
    const translator = new Translator({ model: opus })
    const text = 'Il viaggio in treno è stato molto piacevole.'
    const glossary = { [text]: 'original' }
    const result = translator.translate(text, { from: detector, glossary })
    glossary[text] = 'changed'
    expect((await result).output).toBe('original')
    const abort = new AbortController()
    const pending = translator.translate(text, { from: detector, signal: abort.signal })
    abort.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    const late = translator.translate(text, { from: detector })
    await translator.terminate()
    await expect(late).rejects.toMatchObject(closed)
    expect(fork).not.toHaveBeenCalled()
    expect(detector.terminated).toBe(false)
    await detector.terminate()
})

it('never assembles incomplete translations, keeps errors keyed and recovers on the same child', async () => {
    const translator = new Translator({ model: opus, calendarGlossary: false })
    const first = translator.translate('Ciao VRAPP domani', { glossary: { VRAPP: 'app' } })
    const [child] = children
    child.reply(ready)
    child.reply({ status: 'result', key: childKey(child, 1, 'translate'), output: ['Hello'] })
    await expect(first).rejects.toThrow('one non-empty translation')
    const second = translator.translate('Troppo lungo')
    child.reply({ status: 'error', key: childKey(child, 2, 'translate'), code: 'ERR_AI_TOKEN_LIMIT', message: 'Split the input' })
    await expect(second).rejects.toMatchObject({ code: 'ERR_AI_TOKEN_LIMIT' })
    const third = translator.translate('Martedì')
    child.reply({ status: 'result', key: childKey(child, 3, 'translate'), output: ['Tuesday'] })
    expect((await third).output).toBe('Tuesday')
    expect(children).toHaveLength(1)
    await translator.terminate()
})

it('rejects invalid encoders and oversized UTF-8 input without spawning', async () => {
    for (const model of [undefined, 'Xenova/modnet', '__proto__', 'https://example.org/']) {
        expect(() => new Embedding({ model } as never)).toThrow(RangeError)
    }
    expect(() => new RemoveBackground({ model: english as never })).toThrow(RangeError)
    expect(() => new Embedding({ model: english, device: 'wasm' as never })).toThrow(RangeError)
    const encoder = new Embedding({ model: english })
    const large = 'é'.repeat(MAX_EMBEDDING_TEXT_BYTES / 2 + 1)
    for (const input of [null, [], ['ok', '\t'], [1], Array.from({ length: 17 }).fill('ok'), large]) {
        await expect(encoder.embed(input as never)).rejects.toThrow()
    }
    await expect(encoder.embed('ok', { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
    await encoder.terminate()
    await expect(encoder.embed('ok')).rejects.toMatchObject(closed)
    expect(fork).not.toHaveBeenCalled()
})

it('rejects symbolic links in a text mirror before reading a model asset', async () => {
    const root = await mkdtemp(join(tmpdir(), 'embedding assets-'))
    const directory = join(root, english, 'resolve', models[english].revision)
    try {
        await mkdir(directory, { recursive: true })
        await symlink(root, join(directory, 'onnx'), 'junction')
        await expect(verifiedDirectory(root, english, models[english])).rejects.toThrow('Model assets')
    }
    finally {
        await rm(root, { force: true, recursive: true })
    }
})

it('snapshots text, shares startup, and isolates each vector from other inputs and IPC memory', async () => {
    const encoder = new Embedding({ model: multilingual })
    expect(encoder.indexIdentity).toBe(embeddingIdentity(multilingual))
    const abort = new AbortController()
    const startup = encoder.init({ signal: abort.signal })
    const input = ['é'.repeat(MAX_EMBEDDING_TEXT_BYTES / 2), 'second']
    const pending = encoder.embed(input)
    input[1] = 'mutated'
    abort.abort()
    await expect(startup).rejects.toMatchObject({ name: 'AbortError' })
    expect(children).toHaveLength(1)
    const [child] = children
    child.reply(ready)
    expect(child.messages[0]).toMatchObject({ model: multilingual })
    expect(child.messages[1]).toMatchObject({ action: 'embed', texts: [input[0], 'second'] })
    const output = new Float32Array(768)
    output[0] = 1
    output[385] = 1
    child.reply({ status: 'result', key: childKey(child, 1), output })
    const result = await pending
    output.fill(0)
    expect(result.output.map(v => v.indexOf(1))).toEqual([0, 1])
    expect(result.output[0].buffer.byteLength).toBe(384 * 4)
    expect(result.output[0].buffer).not.toBe(result.output[1].buffer)
    await encoder.terminate()
})

it.each(['type', 'count', 'nan', 'zero', 'norm'])('rejects invalid embedding %s without echoing input or blocking the next job', async (failure) => {
    const encoder = new Embedding({ model: english })
    const first = encoder.embed('private request')
    const next = encoder.embed('retry')
    const [child] = children
    child.reply(ready)
    const outputs = { type: Buffer.alloc(384), count: new Float32Array(768), nan: unit().fill(Number.NaN), zero: new Float32Array(384), norm: unit().fill(1) }
    child.reply({ status: 'result', key: childKey(child, 1), output: outputs[failure as keyof typeof outputs] })
    await expect(first).rejects.toThrow(/^(?:Unexpected embedding tensor shape or type|Expected a finite unit embedding)$/u)
    child.reply({ status: 'result', key: childKey(child, 2), output: unit() })
    expect((await next).output[0]).toEqual(unit())
    await encoder.terminate()
})

it('retains the active embedding slot after abort and skips a cancelled batch in the queue', async () => {
    const encoder = new Embedding({ model: english, maxPending: 2 })
    const active = new AbortController()
    const queued = new AbortController()
    const first = encoder.embed('first', { signal: active.signal })
    const second = encoder.embed('never sent', { signal: queued.signal })
    const [child] = children
    child.reply(ready)
    active.abort()
    await expect(first).rejects.toMatchObject({ name: 'AbortError' })
    await expect(encoder.embed('busy')).rejects.toMatchObject({ code: 'ERR_AI_BUSY' })
    queued.abort()
    await expect(second).rejects.toMatchObject({ name: 'AbortError' })
    const retry = encoder.embed('retry')
    expect(child.messages.map(m => m.action)).toEqual(['init', 'embed', 'cancel'])
    child.reply({ status: 'result', key: childKey(child, 1), output: unit() })
    expect(child.messages[3]).toMatchObject({ texts: ['retry'] })
    child.reply({ status: 'result', key: childKey(child, 3), output: unit() })
    await retry
    await encoder.terminate()
})

it('rejects a build under query pressure without losing the live index or retrying implicitly', async () => {
    const encoder = new Embedding({ model: english, maxPending: 1 })
    const index = new SemanticSearch<{ id: number, title: string }>(encoder)
    const pending = index.index([{ id: 1, title: 'Lamp' }], { id: 'id', fields: ['title'] })
    const [child] = children
    child.reply(ready)
    child.reply({ status: 'result', key: childKey(child, 1), output: unit() })
    await pending
    const query = index.search('light')
    const changes = { upsert: [{ id: 2, title: 'Desk' }] }
    await expect(index.update(changes)).rejects.toMatchObject({ code: 'ERR_AI_BUSY' })
    expect(index.size).toBe(1)
    child.reply({ status: 'result', key: childKey(child, 2), output: unit() })
    expect((await query)[0].id).toBe(1)
    expect(child.messages).toHaveLength(3)
    const retry = index.update(changes)
    child.reply({ status: 'result', key: childKey(child, 3), output: unit() })
    expect(await retry).toBe(2)
    await encoder.terminate()
})

it('preserves the published snapshot on timeout and sends only projected fields', async () => {
    vi.useFakeTimers()
    const encoder = new Embedding({ model: english, timeoutMs: 100 })
    const index = new SemanticSearch<{ id: number, title: string, private?: string }>(encoder)
    const initial = index.index([{ id: 1, title: 'Lamp', private: 'other' }], { id: 'id', fields: ['title'] })
    const [child] = children
    child.reply(ready)
    expect(child.messages[1]).toEqual({ action: 'embed', key: childKey(child, 1), texts: ['Lamp'] })
    child.reply({ status: 'result', key: childKey(child, 1), output: unit() })
    await initial
    const pending = index.update({ upsert: [{ id: 2, title: 'Table' }] })
    const queued = encoder.embed('pending')
    const results = Promise.allSettled([pending, queued])
    vi.advanceTimersByTime(100)
    expect(await results).toMatchObject([{ reason: { name: 'TimeoutError' } }, { reason: { code: 'ERR_AI_NOT_STARTED' } }])
    expect(index.size).toBe(1)
    expect((await index.search('lamp', { mode: 'keyword' }))[0].id).toBe(1)
    expect(children).toHaveLength(1)
    await encoder.terminate()
})

it('validates server configuration and input before starting the process', async () => {
    for (const options of [{ model: '__proto__' }, { model: 'briaai/RMBG-1.4' }, { device: 'webgpu' }, { modelPath: 'https://example.org/' }, { modelPath: '' }, { maxPending: 0 }, { maxPending: 17 }, { timeoutMs: Infinity }]) {
        expect(() => new RemoveBackground(options as never)).toThrow()
    }
    const r = new RemoveBackground()
    expect(r.ready).toBe(false)
    for (const input of ['photo.jpg', 'https://example.org/', new Uint16Array(8), Buffer.from('<svg/>'), Buffer.from('%PDF'), image.subarray(0, 0), new Uint8Array(25 * 1024 * 1024 + 1)]) {
        await expect(r.predict(input as Uint8Array)).rejects.toThrow()
    }
    await expect(r.predict(image, { type: 'image/jpeg' as never })).rejects.toThrow('PNG or WebP')
    await expect(r.predict(image, { refineEdges: 'false' as never })).rejects.toThrow('refineEdges')
    await expect(r.predict(image, { type: 'image/webp', quality: Number.NaN })).rejects.toThrow('Quality')
    await expect(r.predict(image, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
    await expect(r.predictBatch(image as never).next()).rejects.toThrow('iterable')
    expect((await r.predictBatch([]).next()).done).toBe(true)
    await r.terminate()
    expect(fork).not.toHaveBeenCalled()
})

it('rejects a linked model directory and a modified processor configuration before loading ONNX', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cutout assets-'))
    const id = 'Xenova/modnet'
    const info = models[id]
    const model = join(root, id, 'resolve', info.revision)
    try {
        await mkdir(model, { recursive: true })
        await mkdir(join(root, 'linked'))
        const config = { 'model_type': 'modnet', 'transformers.js_config': { dtype: 'fp32' } }
        await writeFile(join(model, 'config.json'), JSON.stringify(config, null, 2))
        await writeFile(join(model, 'preprocessor_config.json'), '{}')
        await symlink(join(root, 'Xenova'), join(root, 'linked', 'Xenova'), 'junction')
        await expect(verifiedDirectory(join(root, 'linked'), id, info)).rejects.toThrow('Invalid model file')
        await expect(verifiedDirectory(root, id, info)).rejects.toThrow('Unexpected model digest: preprocessor_config.json')
    }
    finally {
        await rm(root, { recursive: true, force: true })
    }
})

it.each([undefined, 'failed'])('rejects startup when the launcher throws a non-Error value (%s)', async (reason) => {
    const r = new RemoveBackground()
    fork.mockImplementationOnce(() => {
        throw reason
    })
    await expect(r.init()).rejects.toBeInstanceOf(Error)
    expect(r.ready).toBe(false)
    await r.terminate()
})

it('preserves a caller-defined abort reason while waiting for startup', async () => {
    const r = new RemoveBackground()
    const controller = new AbortController()
    const pending = r.init({ signal: controller.signal })
    const reason = { cancelled: true }
    controller.abort(reason)
    await expect(pending).rejects.toBe(reason)
    await r.terminate()
})

it('shares startup, snapshots only the input view and runs one job at a time', async () => {
    const r = new RemoveBackground()
    const controller = new AbortController()
    const a = r.init({ signal: controller.signal })
    const b = r.init()
    const backing = new Uint8Array([0, ...image, 0])
    const first = r.predict(backing.subarray(1, 5))
    const second = r.predict(image, { type: 'image/webp', quality: 0.6 })
    backing.fill(0)
    controller.abort()
    await expect(a).rejects.toMatchObject({ name: 'AbortError' })
    expect(children).toHaveLength(1)
    const [child] = children
    expect(child.messages).toMatchObject([{ action: 'init', model: 'Xenova/modnet' }])
    child.reply(ready)
    await expect(b).resolves.toEqual(ready)
    expect(r.ready).toBe(true)
    expect(child.messages).toHaveLength(2)
    expect(child.messages[1]).toMatchObject({ action: 'predict', input: image, type: 'image/png' })
    child.reply({ status: 'result', key: 'stale', output: image })
    child.finish(1)
    expect(child.messages[2]).toMatchObject({ type: 'image/webp', quality: 0.6 })
    child.finish(2)
    const [one, two] = await Promise.all([first, second])
    expect(one.output[0]).toBe(1)
    expect(two.output[0]).toBe(2)
    expect(one.key).not.toBe(two.key)
    await r.terminate()
})

it('rejects encoding options and invalid raw requests before loading the model', async () => {
    const r = new RemoveBackground()
    await expect(r.predictPixels(image, { type: 'image/png' } as never)).rejects.toThrow(TypeError)
    await expect(r.predictMask(image, { quality: 0.9 } as never)).rejects.toThrow(TypeError)
    await expect(r.predictMask(image, { refineEdges: 1 as never })).rejects.toThrow('refineEdges')
    await expect(r.predictPixels(Buffer.from('invalid'))).rejects.toMatchObject({ code: 'ERR_AI_IMAGE_INVALID' })
    await expect(r.predictMask(image, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
    await r.terminate()
    await expect(r.predictPixels(image)).rejects.toMatchObject(closed)
    expect(fork).not.toHaveBeenCalled()
})

it('rejects invalid guides and shared batch guides before starting a child', async () => {
    const r = new RemoveBackground()
    const guideMask = { data: new Uint8Array(2), width: 2, height: 1 }
    const invalid = { code: 'ERR_AI_GUIDE_MASK' }
    for (const change of [
        { width: 0 },
        { width: 0.5 },
        { height: -1 },
        { width: 8193 },
        { height: 8193 },
        { width: 4097, height: 4096 },
        { data: new Uint8Array(3) },
        { data: new Int8Array(2) },
        { feather: -1 },
        { feather: 65 },
        { feather: 1.5 },
        { feather: Number.NaN },
        { feather: null },
    ]) {
        await expect(r.predictPixels(image, { guideMask: { ...guideMask, ...change } as never })).rejects.toMatchObject(invalid)
    }
    await expect(r.predictMask(image, { guideMask: null as never })).rejects.toMatchObject(invalid)
    await expect(r.predictBatch([image], { guideMask } as never).next()).rejects.toMatchObject(invalid)
    await r.terminate()
    expect(fork).not.toHaveBeenCalled()
})

it('copies only the admitted guide view and never forwards unrelated properties', async () => {
    const r = new RemoveBackground()
    const backing = Buffer.from([7, 0, 128, 255, 8])
    const guideMask = { data: backing.subarray(1, 4), width: 3, height: 1, feather: 2, private: 'unused' }
    const first = r.predict(image, { guideMask })
    backing.fill(9)
    guideMask.feather = 0
    guideMask.width = 1
    const [child] = children
    child.reply(ready)
    const request = child.messages[1]
    expect(request).toMatchObject({ action: 'predict', type: 'image/png' })
    if (request.action !== 'predict') {
        throw new Error('Expected cutout request')
    }
    expect(request.guideMask).toEqual({ width: 3, height: 1, data: new Uint8Array([0, 128, 255]), feather: 2 })
    expect(request.guideMask?.data.buffer.byteLength).toBe(3)
    child.finish(1)
    await first
    await r.terminate()
})

it.each(['cutout', 'ocr'])('does not copy bytes appended to growing views after %s admission', async (kind) => {
    const r = kind === 'ocr' ? new Ocr({ language: 'en' }) : new RemoveBackground()
    const imageBuffer = new SharedArrayBuffer(5, { maxByteLength: 10 })
    const guideBuffer = new SharedArrayBuffer(4, { maxByteLength: 8 })
    const input = new Uint8Array(imageBuffer, 1)
    const data = new Uint8Array(guideBuffer, 1)
    input.set(image)
    data.set([0, 128, 255])
    const signal = new AbortController().signal
    // Simulate another thread growing both stores between validation and the queued copy.
    vi.spyOn(signal, 'throwIfAborted').mockImplementationOnce(() => {}).mockImplementationOnce(() => {
        imageBuffer.grow(10)
        guideBuffer.grow(8)
    })
    const first = r instanceof Ocr
        ? r.recognize(input, { signal })
        : r.predict(input, { signal, guideMask: { data, width: 3, height: 1 } })
    const [child] = children
    child.reply(ready)
    const request = child.messages[1]
    const stopped = expect(first).rejects.toMatchObject(closed)
    await r.terminate()
    await stopped
    expect([input.byteLength, data.byteLength]).toEqual([9, 7])
    expect(request).toMatchObject({ action: kind === 'ocr' ? 'recognize' : 'predict', input: image })
    if (request.action === 'predict') {
        expect(request.guideMask?.data).toEqual(new Uint8Array([0, 128, 255]))
    }
})

it('counts guides against the 64 MiB limit and releases queued guide bytes on abort', async () => {
    const r = new RemoveBackground({ maxPending: 5 })
    const guideMask = { width: 4096, height: 4096, data: new Uint8Array(4096 * 4096) }
    const controller = new AbortController()
    const requests = [r.predict(image, { guideMask }), r.predictMask(image, { guideMask })]
    const queued = r.predictPixels(image, { guideMask, signal: controller.signal })
    await expect(r.predictMask(image, { guideMask })).rejects.toMatchObject({ code: 'ERR_AI_BUSY' })
    controller.abort()
    await expect(queued).rejects.toMatchObject({ name: 'AbortError' })
    const results = Promise.allSettled([...requests, r.predict(image, { guideMask })])
    await r.terminate()
    expect(await results).toMatchObject(Array.from({ length: 3 }, () => ({ status: 'rejected', reason: closed })))
})

it('shares admission and cancellation between pixel, mask and encoded jobs', async () => {
    const r = new RemoveBackground({ maxPending: 2 })
    const abort = new AbortController()
    const source = new Uint8Array([0, ...image, 0])
    const pixels = r.predictPixels(source.subarray(1, 5), { refineEdges: true, signal: abort.signal })
    source.fill(0)
    const mask = r.predictMask(image)
    const [child] = children
    child.reply(ready)
    const request = child.messages[1]
    expect(request).toMatchObject({ action: 'predict', input: image, channels: 4, refineEdges: true })
    abort.abort('cancelled')
    await expect(pixels).rejects.toBe('cancelled')
    await expect(r.predict(image)).rejects.toMatchObject({ code: 'ERR_AI_BUSY' })
    child.finish(1)
    const next = child.messages[3]
    expect(next).toMatchObject({ action: 'predict', channels: 1, refineEdges: false })
    if (next.action !== 'predict') {
        throw new Error('Expected mask request')
    }
    child.reply({ status: 'result', key: next.key, output: { width: 2, height: 1, channels: 1, data: new Uint8Array([0, 120]).buffer } })
    const result = await mask
    expect(result).toMatchObject({ status: 'result', key: next.key, output: { width: 2, height: 1, channels: 1 } })
    expect(Buffer.isBuffer(result.output.data)).toBe(true)
    expect([...result.output.data]).toEqual([0, 120])
    const regular = r.predict(image)
    child.finish(4)
    expect((await regular).output).toEqual(Buffer.from([4]))
    await r.terminate()
})

it.each([
    { width: 1, height: 1, channels: 1, data: new ArrayBuffer(1) },
    { width: 1, height: 1, channels: 4, data: new ArrayBuffer(3) },
    { width: 0, height: 1, channels: 4, data: new ArrayBuffer(0) },
    { width: 0.5, height: 2, channels: 4, data: new ArrayBuffer(4) },
    { width: 8193, height: 1, channels: 4, data: new ArrayBuffer(8193 * 4) },
    { width: 1, height: 1, channels: 4, data: Buffer.alloc(4) },
])('rejects inconsistent pixel replies (%#) and keeps the model usable', async (output) => {
    const r = new RemoveBackground()
    const pending = r.predictPixels(image)
    const [child] = children
    child.reply(ready)
    const request = child.messages[1]
    if (request.action !== 'predict') {
        throw new Error('Expected pixel request')
    }
    child.reply({ status: 'result', key: request.key, output } as Reply)
    await expect(pending).rejects.toThrow(TypeError)
    const retry = r.predict(image)
    child.finish(2)
    expect((await retry).output).toEqual(Buffer.from([2]))
    await r.terminate()
})

it('snapshots the refinement flag for the full batch and leaves other requests unchanged', async () => {
    const remover = new RemoveBackground()
    const options = { refineEdges: true }
    const batch = remover.predictBatch([image, image], options)
    const first = batch.next()
    const [child] = children
    child.reply(ready)
    options.refineEdges = false
    child.finish(1)
    await first
    const second = batch.next()
    child.finish(2)
    await second
    await batch.return()
    const regular = remover.predict(image)
    child.finish(3)
    await regular
    expect(child.messages.slice(1)).toMatchObject([{ refineEdges: true }, { refineEdges: true }, { refineEdges: false }])
    await remover.terminate()
})

it('cancels queued work immediately but retains a running slot until the child replies', async () => {
    const r = new RemoveBackground({ maxPending: 2 })
    const active = new AbortController()
    const queued = new AbortController()
    const first = r.predict(image, { signal: active.signal })
    const second = r.predict(image, { signal: queued.signal })
    const [child] = children
    child.reply(ready)
    const reason = new Error('client disconnected')
    active.abort(reason)
    await expect(first).rejects.toBe(reason)
    await expect(r.predict(image)).rejects.toMatchObject({ code: 'ERR_AI_BUSY' })
    queued.abort()
    await expect(second).rejects.toMatchObject({ name: 'AbortError' })
    const retry = r.predict(image)
    expect(child.messages.map(x => x.action)).toEqual(['init', 'predict', 'cancel'])
    child.finish(1)
    child.finish(3)
    expect((await retry).output[0]).toBe(3)
    await r.terminate()
})

it('bounds compressed bytes separately from the number of admitted requests', async () => {
    const r = new RemoveBackground()
    const large = Buffer.alloc(22 * 1024 * 1024)
    image.copy(large)
    const pending = Promise.allSettled([r.predict(large), r.predict(large)])
    await expect(r.predict(large)).rejects.toMatchObject({ code: 'ERR_AI_BUSY' })
    await r.terminate()
    expect((await pending).every(result => result.status === 'rejected')).toBe(true)
})

it.each(['init', 'exit', 'error', 'disconnect', 'timeout', 'send'])('settles pending jobs after %s failure and retries only on demand', async (failure) => {
    vi.useFakeTimers()
    const r = new RemoveBackground({ timeoutMs: 2000 })
    const first = r.predict(image)
    const second = r.predict(image)
    const [child] = children
    const result = Promise.allSettled([first, second])
    if (failure === 'init') {
        child.reply({ status: 'error', message: 'load failed' })
    }
    else {
        if (failure === 'send') {
            child.send.mockImplementationOnce(() => {
                throw new Error('send failed')
            })
        }
        child.reply(ready)
        if (failure === 'timeout') {
            vi.advanceTimersByTime(2000)
        }
        else if (failure !== 'send') {
            child.emit(failure, new Error('failed'))
        }
    }
    expect((await result).every(item => item.status === 'rejected')).toBe(true)
    expect(r.ready).toBe(false)
    expect(children).toHaveLength(1)
    const retry = r.init()
    child.reply(ready)
    expect(r.ready).toBe(false)
    children[1].reply(ready)
    await retry
    expect(r.ready).toBe(true)
    await r.terminate()
    expect(vi.getTimerCount()).toBe(0)
})

it('honors shared abort signals even when an earlier listener stops propagation', async () => {
    const remover = new RemoveBackground({ maxPending: 2 })
    const controller = new AbortController()
    const { signal } = controller
    signal.addEventListener('abort', event => event.stopImmediatePropagation(), { once: true })
    const starting = remover.init({ signal })
    const queued = remover.predict(image, { signal })
    const [child] = children
    controller.abort()
    await Promise.resolve()
    expect(getEventListeners(signal, 'abort')).toHaveLength(0)
    child.reply(ready)
    expect(child.messages).toHaveLength(1)
    await expect(starting).rejects.toMatchObject({ name: 'AbortError' })
    await expect(queued).rejects.toMatchObject({ name: 'AbortError' })
    const active = new AbortController()
    active.signal.addEventListener('abort', event => event.stopImmediatePropagation(), { once: true })
    const pending = remover.predict(image, { signal: active.signal })
    active.abort()
    expect(child.messages[2]).toMatchObject({ action: 'cancel' })
    child.finish(1)
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    await remover.terminate()
})

it('distinguishes unsent requests when the active inference times out', async () => {
    vi.useFakeTimers()
    const r = new RemoveBackground({ timeoutMs: 100 })
    const active = r.predict(image)
    const queued = r.predict(image)
    const results = Promise.allSettled([active, queued])
    children[0].reply(ready)
    vi.advanceTimersByTime(100)
    expect(await results).toMatchObject([
        { status: 'rejected', reason: { name: 'TimeoutError' } },
        { status: 'rejected', reason: { code: 'ERR_AI_NOT_STARTED' } },
    ])
    await r.terminate()
})

it.each(['retry', 'shutdown'])('waits for the failed child to close before %s', async (action) => {
    const r = new RemoveBackground()
    const first = r.init()
    const [old] = children
    old.kill.mockImplementationOnce(() => {})
    old.emit('error', new Error('failed'))
    await expect(first).rejects.toThrow('stopped unexpectedly')
    const retry = r.init()
    expect(children).toHaveLength(1)
    if (action === 'shutdown') {
        const stopping = r.terminate()
        await expect(retry).rejects.toMatchObject(closed)
        old.emit('close')
        await stopping
        expect(children).toHaveLength(1)
    }
    else {
        old.emit('close')
        await Promise.resolve()
        expect(children).toHaveLength(2)
        children[1].reply(ready)
        await retry
        await r.terminate()
    }
})

it('terminates during initialization, detaches listeners and rejects new work', async () => {
    const r = new RemoveBackground()
    const { signal } = new AbortController()
    const started = r.init({ signal })
    const prediction = r.predict(image, { signal })
    const pending = Promise.allSettled([started, prediction])
    await Promise.all([r.terminate(), r.terminate()])
    expect(r.terminated).toBe(true)
    expect(children[0].kill).toHaveBeenCalledOnce()
    expect(getEventListeners(signal, 'abort')).toHaveLength(0)
    for (const result of await pending) {
        expect(result).toMatchObject({ status: 'rejected', reason: closed })
    }
    await expect(r.init()).rejects.toMatchObject(closed)
    await expect(r.predict(image)).rejects.toMatchObject(closed)
})

it.each(['abort', 'terminate', 'break'])('does not pull an extra image after %s between batch results', async (action) => {
    const r = new RemoveBackground()
    const next = vi.fn()
    const close = vi.fn()
    function* photos() {
        try {
            yield image
            next()
            yield image
        }
        finally {
            close()
        }
    }
    const controller = new AbortController()
    const batch = r.predictBatch(photos(), { signal: controller.signal })
    expect(fork).not.toHaveBeenCalled()
    const first = batch.next()
    children[0].reply(ready)
    children[0].finish(1)
    expect(await first).toMatchObject({ done: false, value: { index: 0, status: 'result' } })
    if (action === 'break') {
        await batch.return()
    }
    else {
        if (action === 'abort') {
            controller.abort()
        }
        else {
            await r.terminate()
        }
        await expect(batch.next()).rejects.toMatchObject({ name: action === 'abort' ? 'AbortError' : 'InvalidStateError' })
    }
    expect(next).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledOnce()
    await r.terminate()
})
