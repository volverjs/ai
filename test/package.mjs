import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import process from 'node:process'
import { build } from 'vite'

const app = mkdtempSync(join(tmpdir(), 'ai consumer-'))
const run = (bin, args) => execFileSync(bin, args, { stdio: 'inherit' })
run('pnpm', ['pack', '--pack-destination', app])
const archive = readdirSync(app).find(name => name.endsWith('.tgz'))
assert(archive)
writeFileSync(join(app, 'package.json'), JSON.stringify({ type: 'module', private: true }))
run('npm', ['install', '--prefix', app, '--offline', '--ignore-scripts', '--no-audit', '--no-fund', join(app, archive)])
const deps = join(app, 'node_modules')
assert(!existsSync(join(deps, 'vue')) && !existsSync(join(deps, '@huggingface/transformers')) && !existsSync(join(deps, 'eld')))
const notices = ['LICENSE', 'CREDITS.md', ...['eld', 'embedpdf', 'intlify', 'onnxruntime', 'papaparse', 'pdfium', 'tesseract', 'yaml'].map(name => `public/licenses/${name}.txt`)]
for (const file of notices) {
    assert.deepEqual(readFileSync(join(deps, '@volverjs/ai', file)), readFileSync(file), `Missing or changed notice: ${file}`)
}
assert.match(readFileSync(join(deps, '@volverjs/ai/public/licenses/onnxruntime.txt'), 'utf8'), /Copyright \(c\) Microsoft Corporation/)
assert(readFileSync(join(deps, '@volverjs/ai/CREDITS.md'), 'utf8').includes(readFileSync('node_modules/@huggingface/transformers/LICENSE', 'utf8').trim()))
assert(!existsSync(join(deps, 'tesseract.js-core')))
assert(!existsSync(join(deps, 'sharp')) && !existsSync(join(deps, 'onnxruntime-node')) && !existsSync(join(deps, '@types/node')))
const smoke = join(app, 'server.mjs')
writeFileSync(smoke, `import assert from 'node:assert/strict'
import { Embedding, formatTranscript, LanguageDetector, Ocr, RemoveBackground, resolveSourceLanguage, SemanticSearch, Transcription, Translator } from '@volverjs/ai/node'
const modelPath = import.meta.dirname
const encoder = new Embedding({ model: 'Xenova/all-MiniLM-L6-v2', modelPath })
const search = new SemanticSearch(encoder)
assert.equal(search.size, 0)
const detector = new LanguageDetector()
const translator = new Translator({ model: 'Xenova/opus-mt-it-en', modelPath })
try {
    assert.equal(resolveSourceLanguage((await detector.detect('Il viaggio in treno è stato molto piacevole.')).output), 'it')
    assert.deepEqual((await detector.detect('123')).output, [])
    assert.equal((await translator.translate('Martedì 09:00')).output, 'Tuesday 09:00')
    await assert.rejects(translator.translate('OK', { from: detector }), /Uncertain/)
    assert.equal(translator.ready, false)
} finally { await detector.terminate() }
const reader = new Ocr({ language: 'it', modelPath })
try {
    await assert.rejects(reader.init(), process.argv[2] === 'peers' ? /local model/ : /Install sharp/)
} finally { await reader.terminate() }
assert.equal(formatTranscript({ text: 'Example', segments: [], language: 'en', duration: 1 }, 'txt'), 'Example')
for (const model of [translator, encoder, new RemoveBackground({ modelPath }), new Transcription({ model: 'Xenova/whisper-tiny', modelPath })]) {
    try {
        assert.equal(model.ready, false)
        await assert.rejects(model.init(), process.argv[2] === 'peers' ? /local model/ : /Install @huggingface/)
    } finally { await model.terminate() }
}`)
run(process.execPath, [smoke])
assert(!readdirSync(join(deps, '@volverjs/ai'), { recursive: true }).some(file => /\.(?:wasm|onnx|traineddata(?:\.gz)?)$/.test(file)))
const pdfTest = join(app, 'documents.mjs')
writeFileSync(pdfTest, readFileSync(new URL('./documents.mjs', import.meta.url)))
writeFileSync(join(app, 'pdfFixture.mjs'), readFileSync(new URL('./pdfFixture.mjs', import.meta.url)))
assert(!existsSync(join(deps, '@embedpdf/pdfium')))
assert(existsSync(join(deps, '.bin/volver-ai')))
assert(statSync(join(deps, '@volverjs/ai/dist/node/pdf.js')).size < 1000000, 'PDFium must stay external')
run(process.execPath, [pdfTest, resolve('node_modules/@embedpdf/pdfium/dist/pdfium.wasm')])
const entry = join(app, 'check.ts')
const check = () => run('tsc', ['--ignoreConfig', '--strict', '--module', 'esnext', '--moduleResolution', 'bundler', '--target', 'es2022', '--noEmit', entry])
const core = `import { DocumentReader, type DocumentPage, type DocumentPassage, splitDocumentPage } from '@volverjs/ai/documents'
import { type DocumentField, extractDocumentFields, type FieldKind, type FieldRequest, reviewDocumentField } from '@volverjs/ai/documents'
const fieldRequest: FieldRequest = { documentId: 'v2', kinds: ['date', 'amount'], dateOrder: 'DMY', decimalSeparator: ',' }
const fields: DocumentField[] = await new DocumentReader().readFields(new Blob(), fieldRequest)
const checked: FieldKind = reviewDocumentField(fields[0], 'rejected').kind
// @ts-expect-error Review is explicit and does not mutate the source candidate.
fields[0].approval = 'approved'
// @ts-expect-error Never execute a caller-supplied pattern.
extractDocumentFields('v2', {} as DocumentPage, { identifierLabels: [/abc/] })
import { createKeywordSearch } from '@volverjs/ai'
const pdf = new DocumentReader({ ocr: 'auto', language: 'en', assetBaseUrl: '/models' })
const pages: AsyncIterable<DocumentPage> = pdf.read(new Blob(), { preview: true })
const passages: DocumentPassage[] = await pdf.readPassages(new Blob(), { documentId: 'report', maxLength: 300 })
for await (const page of pages) splitDocumentPage('report', page)
const find = createKeywordSearch(passages, { id: 'id', fields: ['text'] })
const citation: number = find('tax')[0].item.start
// @ts-expect-error PDF inputs are local, not URLs.
pdf.read('https://example.org/doc.pdf')
import { Embedding, LanguageDetector, SemanticSearch, Transcription, Translator, RemoveBackground, formatTranscript, getLanguageDetectionCapabilities, getTranslationCapabilities, models, startMicrophone } from '@volverjs/ai'
import { Ocr, ocrAssets, type OcrResult, type OcrTranslation, resolveSourceLanguage, translateOcr } from '@volverjs/ai'
import { prepareDocument, startCamera, type DocumentCorners, type ImageErrorCode } from '@volverjs/ai'
const imageErrors: Record<ImageErrorCode, string> = { ERR_AI_IMAGE_INVALID: 'Replace', ERR_AI_IMAGE_LIMIT: 'Resize', ERR_AI_IMAGE_ASPECT_RATIO: 'Crop' }
const camera = await startCamera(document.createElement('video'), { facingMode: 'environment' })
const pageCorners: DocumentCorners = [{x: 0.1, y: 0}, {x: 0.9, y: 0}, {x: 1, y: 1}, {x: 0, y: 1}]
const scan: Blob = await prepareDocument(await camera.capture(), { corners: pageCorners, enhance: true })
const reader = new Ocr({ language: 'it', assetBaseUrl: '/ocr' })
const photo = new File(['image'], 'photo.png', { type: 'image/png' })
const recognized: OcrResult = (await reader.recognize(photo, { layout: 'line' })).output
const width: number = recognized.words[0].width
const sourceLanguage: string = resolveSourceLanguage([{ detectedLanguage: 'it', confidence: 1 }])
import { createGlossary, type TranslationGlossary } from '@volverjs/ai'
const glossary: TranslationGlossary = createGlossary({ 'Codice articolo': 'Item code' })
const documentTranslator = new Translator({ model: 'Xenova/opus-mt-it-en', glossary })
const translatedPage: OcrTranslation = await translateOcr(recognized, documentTranslator, { from: sourceLanguage, to: 'en', calendarGlossary: true })
const translatedDay: string = (await documentTranslator.translate('Martedì', { from: 'it', to: 'en', glossary: { Martedì: 'Tue' } })).output
// @ts-expect-error Glossary values are literal strings.
createGlossary({ Tuesday: 2 })
const size: number = ocrAssets.core.bytes + ocrAssets.it.bytes
// @ts-expect-error OCR never accepts a remote URL.
reader.recognize('https://example.org/photo.png')
reader.terminate()
const speech = new Transcription({ model: 'Xenova/whisper-tiny' })
const recording = await startMicrophone({ maxSeconds: 30 })
recording.stop()
const transcript = await speech.transcribe(await recording.result, { language: 'it' })
const captions: string = formatTranscript(transcript.output, 'vtt')
speech.terminate()
const detection = await getLanguageDetectionCapabilities({ provider: 'auto' })
const detector = new LanguageDetector({ provider: 'auto', allowFallback: true })
await detector.init()
const language: string = (await detector.detect('Buona giornata!')).output[0].detectedLanguage
const automatic = await new Translator({ model: 'Xenova/opus-mt-en-it' }).translate('Good morning, how are you?', { from: detector, to: 'it' })
detector.terminate()
const model = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2'
const encoder = new Embedding({ model })
const index = new SemanticSearch<{ id: number, title: string }>(encoder, { cacheKey: 'help' })
const cached: boolean = index.cacheHit
const records = [{ id: 1, title: 'Rimborso' }]
const config = { id: 'id', fields: ['title'] } as const
await index.index(records, config)
const data: ArrayBuffer = await index.exportIndex()
await index.importIndex(data, records, config)
await index.update({ upsert: records, remove: [2] })
const reused: number = index.indexStats.reused
const title: string = (await index.search('refund', { topK: 1, mode: 'hybrid', semanticWeight: 0.6 }))[0].item.title
const comparison = await index.compare('Refund', { queryNormalization: 'preserve' })
const hybridTitle: string = comparison.hybrid[0].item.title
const vector: Float32Array = (await encoder.embed('refund')).output[0]
const options = { provider: 'auto', from: 'en', to: 'it', model: 'Xenova/opus-mt-en-it', allowFallback: true } as const
const info = await getTranslationCapabilities(options)
const text: string = (await new Translator(options).translate('Good morning')).output
const remover = new RemoveBackground()
const image: Blob = (await remover.predict('blob:local')).output
// @ts-expect-error Raw cutouts are available only on the Node entry.
remover.predictPixels(image)
const local: Blob = (await remover.predict(new File([image], 'photo.png'), { refineEdges: true })).output
// @ts-expect-error Browser refinement also requires a boolean.
remover.predict(image, { refineEdges: 'false' })
for await (const { index, output } of remover.predictBatch([local, '/sample.jpg'], { type: 'image/webp', refineEdges: true })) {
    const item: [number, Blob] = [index, output]
}
// @ts-expect-error A batch must never bind a canvas.
remover.predictBatch([image], { canvas: document.createElement('canvas') })
import { ImageEmbedding, ImageSearch, type ImageFit } from '@volverjs/ai'
const vision = new ImageEmbedding({ device: 'wasm', fit: 'contain', background: '#ffffff' })
const framing: ImageFit = vision.fit
// @ts-expect-error Cover crops the input and has no margins.
new ImageEmbedding({ fit: 'cover', background: '#ffffff' })
const visual = new ImageSearch<{ id: number, image: Blob }>(vision)
await visual.index([{ id: 1, image }], { id: 'id', image: 'image' })
const similar: Blob = (await visual.search('blue coat'))[0].item.image
const projection: Float32Array = (await vision.embedImage(image)).output
// @ts-expect-error Image inputs never fetch remote URLs.
vision.embedImage('https://example.invalid/image.jpg')
// @ts-expect-error Text embeddings are not visual projections.
new ImageSearch(encoder)
vision.terminate()
const revision: string = models['Xenova/modnet'].revision`
writeFileSync(entry, core)
check()
symlinkSync(realpathSync('node_modules/vue'), join(deps, 'vue'), 'junction')
writeFileSync(entry, `${core}
import { useEmbedding, useLanguageDetector, useMicrophone, useSemanticCombobox, useSemanticSearch, useTranscription, useTranslator, useRemoveBackground } from '@volverjs/ai/vue'
import { ref } from 'vue'
import { useCamera, useDocumentReader, useOcr, useOcrTranslator } from '@volverjs/ai/vue'
const documentPage: DocumentPage | undefined = await useDocumentReader().read(new Blob(), { page: 1 })
const uiCamera = useCamera()
await uiCamera.start(document.createElement('video'))
const captured: Blob | undefined = await uiCamera.capture()
uiCamera.stop()
const reviewed = useOcrTranslator({ to: 'en', model: 'Xenova/opus-mt-it-en', glossary })
await reviewed.translate({ text: recognized.text, language: recognized.language }, { calendarGlossary: false })
const translatedText: string | undefined = reviewed.result.value?.text
const uiReader = useOcr({ language: 'en', global: true })
await uiReader.recognize(photo)
const read: string | undefined = uiReader.result.value?.text
const mic = useMicrophone()
const voice = useTranscription({ model: 'Xenova/whisper-tiny', global: true })
const words: string | undefined = (await voice.transcribe(new Float32Array(16000), { language: 'en' }))?.text
mic.cancel()
const languages = useLanguageDetector({ provider: 'local', global: true })
await languages.init().promise
const detected = useTranslator({ model: 'Xenova/opus-mt-it-en' }).translate('Buona giornata!', { from: languages.detector, to: 'en' })
await languages.detect('Buona giornata!')
const confidence: number = languages.result.value[0].confidence
const combo = useSemanticCombobox<typeof records[number]>({ model, ...config, selected: ref<number>(), queryNormalization: 'auto' })
combo.setItems(records)
await combo.importIndex(data, records)
const optionTitle: string = (await combo.searchFunction('Rimborso'))[0].title
const ui = useSemanticSearch<{ id: number, title: string }>({ model })
await ui.importIndex(new Uint8Array(data), records, config)
await ui.update({ upsert: records })
const exported: ArrayBuffer = await ui.exportIndex()
const encoded: number = ui.indexStats.value.encoded
await ui.compare('refund', { topK: 3, semanticWeight: 0.65 })
const comparedTitle: string | undefined = ui.comparison.value?.hybrid[0]?.item.title
const firstTitle: string = ui.results.value[0].item.title
const vectors: Float32Array[] = useEmbedding({ model }).result.value
const result: string = useTranslator(options).translate(ref('Hello')).result.value
const cutouts = useRemoveBackground()
const url: string | undefined = cutouts.predict(ref('blob:local'), { refineEdges: true }).resultUrl.value
const batch: AsyncIterable<{ index: number, output: Blob }> = cutouts.predictBatch([image], { refineEdges: true })`)
check()
const precompile = process.argv[2] === '--browser' && process.argv[4] === '--precompile'
writeFileSync(join(app, 'index.html'), `<!doctype html><meta charset="utf-8"><button id="recovery">Test interrupted loading first</button> <button id="native">Test native</button> <button id="detect">Detect and translate</button> <label>English speech <input type="file" accept="audio/*" id="audio"></label> <button id="transcribe">Test transcription</button> <button id="wasm">Test WASM</button> <button id="webgpu">Test GPU</button> <button id="concurrent">Test concurrent canvas</button> <button id="ocr">Test OCR</button> <label>Local PDF <input id="document" type="file" accept="application/pdf"></label> <button id="pdf">Test PDF</button> <button id="semantic">Test semantic search</button> <button id="visual">Test visual search</button> <button id="bench100">Benchmark 100</button> <button id="bench1000">Benchmark 1000</button> <button id="bench10000">Benchmark 10000</button> <button id="restore">Test IndexedDB 10000</button> ${precompile ? '<button id="precompiled">Test precompiled index</button>' : ''}<output></output><pre></pre><script type="module" src="/browser.mjs"></script>`)
writeFileSync(join(app, 'browser.mjs'), readFileSync(new URL('./browser.mjs', import.meta.url)))
writeFileSync(join(app, 'search-sample.json'), readFileSync(new URL('./fixtures/search-sample.json', import.meta.url)))
writeFileSync(join(app, 'search-catalog.json'), readFileSync(new URL('./fixtures/search-catalog.json', import.meta.url)))
writeFileSync(join(app, 'searchBenchmark.mjs'), readFileSync(new URL('./searchBenchmark.mjs', import.meta.url)))
await build({ root: app, configFile: false, logLevel: 'warn' })
const output = join(app, 'dist')
const assets = readdirSync(join(output, 'assets'))
for (const name of ['translator', 'removeBackground', 'embedding', 'imageEmbedding', 'languageDetector', 'transcription', 'ocr', 'documentScan', 'pdf']) {
    const worker = assets.find(file => file.startsWith(`${name}-`) && file.endsWith('.js'))
    assert(worker, `Missing ${name} worker`)
    assert(statSync(join(output, 'assets', worker)).size < 2_000_000, 'Unexpected inline model or WASM binary')
}
for (const name of assets.filter(name => name.endsWith('.js'))) {
    assert.doesNotMatch(readFileSync(join(output, 'assets', name), 'utf8'), /node:child_process|node:timers|onnxruntime-node|dist\/node\/|["']sharp["']/)
}
console.log('PASS: independent core types, Vue types, Vite bundle and worker assets')

mkdirSync(join(deps, '@types'))
symlinkSync(realpathSync('node_modules/@types/node'), join(deps, '@types/node'), 'junction')
writeFileSync(entry, `import { Buffer } from 'node:buffer'
import { Embedding, SemanticSearch, RemoveBackground, type ImageErrorCode, type NodeEmbeddingModel, type NodeImageModel, type SearchResult } from '@volverjs/ai/node'
const imageLimit: ImageErrorCode = 'ERR_AI_IMAGE_LIMIT'
// @ts-expect-error Queue overload is not an image input error.
const busy: ImageErrorCode = 'ERR_AI_BUSY'
import { createGlossary, LanguageDetector, resolveSourceLanguage, Translator, type LanguagePrediction, type NodeTranslationModel, type TranslationResult } from '@volverjs/ai/node'
import { Ocr, type OcrResult, Transcription, type Transcript, formatTranscript, transcriptionLanguages } from '@volverjs/ai/node'
import { createKeywordSearch, DocumentReader, type DocumentPage, type DocumentPassage, splitDocumentPage } from '@volverjs/ai/node'
import { type DocumentField, type FieldOptions, reviewDocumentField } from '@volverjs/ai/node'
const documents = new DocumentReader({ modelPath: './models', ocr: 'auto', language: 'it' })
const rules: FieldOptions = { identifierLabels: ['lot'], kinds: ['identifier'] }
const candidates: DocumentField[] = await documents.readFields(Buffer.alloc(10), { documentId: 'v1', ...rules })
const decision: DocumentField = reviewDocumentField(candidates[0], 'approved')
// @ts-expect-error Never take a URL or file path from a payload.
documents.readFields('user.pdf', { documentId: 'v1' })
const passages: DocumentPassage[] = await documents.readPassages(Buffer.alloc(10), { documentId: 'v1', signal: AbortSignal.timeout(2000) })
const hits = createKeywordSearch(passages, { id: 'id', fields: ['text'] })('tax')
const citedText: string = hits[0].item.text
// @ts-expect-error A document revision is required.
await documents.readPassages(Buffer.alloc(10), {})
const pages: AsyncIterable<DocumentPage> = documents.read(Buffer.alloc(10), { preview: true })
for await (const page of pages) splitDocumentPage('report', page)
// @ts-expect-error Never open a client-supplied path.
documents.read('user.pdf')
const ocr = new Ocr({ language: 'it', modelPath: './models' })
const page: OcrResult = (await ocr.recognize(Buffer.alloc(10), { layout: 'line', rotation: 90 })).output
const speech = new Transcription({ model: 'Xenova/whisper-tiny' })
const transcript: Transcript = (await speech.transcribe(new Float32Array([0.5]), { language: 'it-IT' })).output
const captions: string = formatTranscript(transcript, 'vtt')
await speech.transcribe(Buffer.alloc(10), { language: transcriptionLanguages[0] })
// @ts-expect-error No client-selected paths or URLs.
ocr.recognize('file.png')
// @ts-expect-error Never treat a path as a recording.
speech.transcribe('file.wav', { language: 'en' })
// @ts-expect-error Provide an explicit spoken language.
speech.transcribe(new Float32Array(2), {})
await Promise.all([ocr.terminate(), speech.terminate()])
const detector = new LanguageDetector()
const predictions: LanguagePrediction[] = (await detector.detect('Good morning, how are you?')).output
const source: string = resolveSourceLanguage(predictions)
const direction: NodeTranslationModel = 'Xenova/opus-mt-en-it'
const translator = new Translator({ model: direction, device: 'cpu', modelPath: './models', glossary: createGlossary({ 'Item code': 'Codice articolo' }) })
const translation: TranslationResult = await translator.translate('Good morning, how are you?', { from: detector, to: 'it', signal: AbortSignal.timeout(1000) })
const text: string = translation.output
await Promise.all([translator.terminate(), detector.terminate()])
// @ts-expect-error Never choose a model implicitly.
new Translator({ from: 'en', to: 'it' })
// @ts-expect-error Server translation only allows pinned OPUS models.
new Translator({ model: 'Xenova/nllb-200-distilled-600M' })
// @ts-expect-error Browser-native detection is unavailable in Node.
new LanguageDetector({ provider: 'native' })
import { ImageEmbedding, ImageSearch, type ImageFit } from '@volverjs/ai/node'
const vision = new ImageEmbedding({ modelPath: './models', fit: 'contain' })
const framing: ImageFit = vision.fit
// @ts-expect-error Stretching is not a supported framing mode.
new ImageEmbedding({ fit: 'stretch' })
const visual = new ImageSearch<{ id: number, image: Buffer, hash: string }>(vision)
await visual.index([], { id: 'id', image: 'image', fingerprint: 'hash' })
const projection: Float32Array = (await vision.embedText('blue coat')).output
const similar: Buffer = (await visual.search(Buffer.alloc(12)))[0].item.image
// @ts-expect-error Never treat a server path as an input image.
vision.embedImage('image.png')
// @ts-expect-error Node has no model download progress.
visual.search('blue coat', { onProgress: () => {} })
await vision.terminate()
const embeddingModel: NodeEmbeddingModel = 'Xenova/all-MiniLM-L6-v2'
const encoder = new Embedding({ model: embeddingModel, modelPath: './models' })
const vector: Float32Array = (await encoder.embed(['hello'], { signal: AbortSignal.timeout(1000) })).output[0]
type Row = { id: number, title: string }
const search = new SemanticSearch<Row>(encoder)
const rows = [{ id: 1, title: 'Lamp' }]
const config = { id: 'id', fields: ['title'] } as const
await search.index(rows, config)
const bytes: number = await search.saveIndex('first.vvai')
await search.importIndex(Buffer.from(await search.exportIndex()), rows, config)
await search.update({ upsert: rows })
const hit: SearchResult<Row> = (await search.search('light', { mode: 'hybrid' }))[0]
await encoder.terminate()
// @ts-expect-error IndexedDB is not a Node persistence option.
new SemanticSearch<Row>(encoder, { cacheKey: 'help' })
// @ts-expect-error The image model cannot produce embeddings.
new Embedding({ model: 'Xenova/modnet' })
const model: NodeImageModel = 'BritishWerewolf/U-2-Netp'
const remover = new RemoveBackground({ model, device: 'cpu', modelPath: './models' })
const image = Buffer.alloc(20)
const result: Buffer = (await remover.predict(image, { refineEdges: true })).output
import type { GuideMask, PixelOutput, PixelRequest } from '@volverjs/ai/node'
const guideMask: GuideMask = { width: 4, height: 3, data: Buffer.alloc(12, 128), feather: 2 }
const options: PixelRequest = { guideMask, refineEdges: true, signal: AbortSignal.timeout(1000) }
const guided: Buffer = (await remover.predict(image, { guideMask, type: 'image/webp' })).output
await remover.predictMask(image, { guideMask })
// @ts-expect-error A shared batch guide cannot track individual image geometry.
remover.predictBatch([image], { guideMask })
// @ts-expect-error One byte per pixel, not probabilities or RGBA.
remover.predictPixels(image, { guideMask: { width: 4, height: 3, data: new Float32Array(12) } })
const pixels: PixelOutput<4> = (await remover.predictPixels(image, options)).output
const mask: PixelOutput<1> = (await remover.predictMask(image)).output
const rgba: Buffer = pixels.data
const alpha: Buffer = mask.data
import type { MessagePort } from 'node:worker_threads'
declare const port: MessagePort
port.postMessage(pixels, [pixels.data.buffer])
port.postMessage(mask, [mask.data.buffer])
// @ts-expect-error A mask is not an RGBA image.
const wrongChannels: PixelOutput<4> = mask
// @ts-expect-error Raw output has no encoder.
remover.predictPixels(image, { type: 'image/webp' })
// @ts-expect-error Compression quality does not apply to alpha bytes.
remover.predictMask(image, { quality: 0.5 })
// @ts-expect-error Edge refinement is a boolean opt-in.
remover.predict(image, { refineEdges: 'false' })
for await (const { output } of remover.predictBatch([image, new Uint8Array(20)], { refineEdges: true })) {
    const png: Buffer = output
}
// @ts-expect-error Never fetch a client-supplied path or URL.
remover.predict('photo.jpg')
// @ts-expect-error The Node runtime is CPU-only.
new RemoveBackground({ device: 'webgpu' })
await remover.terminate()`)
run('tsc', ['--ignoreConfig', '--strict', '--module', 'nodenext', '--lib', 'es2023', '--types', 'node', '--typeRoots', join(deps, '@types'), '--target', 'es2022', '--noEmit', entry])
const linkPeer = (name) => {
    mkdirSync(join(deps, name, '..'), { recursive: true })
    symlinkSync(realpathSync(join('node_modules', name)), join(deps, name), 'junction')
}
linkPeer('@huggingface/transformers')
if (process.argv[2] === '--visual') {
    assert(process.argv[3], 'Pass the root of a pinned local model mirror')
    const textOnly = join(app, 'visual-text.mjs')
    writeFileSync(textOnly, `import assert from 'node:assert/strict'
import { ImageEmbedding } from '@volverjs/ai/node'
const encoder = new ImageEmbedding({ modelPath: process.argv[2] })
try {
    assert.equal((await encoder.embedText('a red circle')).output.length, 512)
    assert(encoder.textReady && !encoder.visionReady)
} finally { await encoder.terminate() }`)
    run(process.execPath, [textOnly, resolve(process.argv[3])])
    console.log('PASS: text-only CLIP inference without a direct Sharp peer')
}
linkPeer('sharp')
run(process.execPath, [smoke, 'peers'])
console.log('PASS: Node-only types, optional native peers and offline failure without model files')
const native = join(app, 'native.mjs')
writeFileSync(native, readFileSync(new URL('./native.mjs', import.meta.url)))
run(process.execPath, [native])
const nodeTest = new Map([
    ['--node', 'node.mjs'],
    ['--node-search', 'node-search.mjs'],
    ['--visual', 'visual.mjs'],
    ['--node-language', 'node-language.mjs'],
    ['--node-media', 'node-media.mjs'],
]).get(process.argv[2])
if (nodeTest) {
    assert(process.argv[3], 'Pass the root of a pinned local model mirror')
    const test = join(app, nodeTest)
    writeFileSync(test, readFileSync(new URL(nodeTest, import.meta.url)))
    run(process.execPath, [test, ...process.argv.slice(3).map(path => resolve(path))])
}

if (process.argv[2] === '--browser') {
    const mirror = process.argv[3]
    assert(mirror && statSync(mirror, { throwIfNoEntry: false })?.isDirectory(), 'Pass a local model mirror as the last argument')
    const root = realpathSync(mirror)
    if (precompile) {
        const { corpus } = await import('./searchBenchmark.mjs')
        const support = JSON.parse(readFileSync(join(app, 'search-sample.json'), 'utf8'))
        const catalog = JSON.parse(readFileSync(join(app, 'search-catalog.json'), 'utf8'))
        const { SemanticSearch } = await import('@volverjs/ai/node')
        const { searchEncoder } = await import('../scripts/searchEncoder.mjs')
        const source = searchEncoder(root)
        try {
            const index = new SemanticSearch(source)
            await index.index(corpus(support, catalog, 10000).items, { id: 'id', fields: ['title', 'description'] })
            await index.saveIndex(join(output, 'products.vvai'))
        }
        finally {
            await source.terminate()
        }
    }
    const runtime = createRequire(import.meta.resolve('@huggingface/transformers'))
    const mime = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.json': 'application/json', '.wasm': 'application/wasm' }
    let offline = false
    const server = createServer((req, res) => {
        const host = `127.0.0.1:${server.address().port}`
        if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== `http://${host}`)) {
            res.writeHead(403).end()
            return
        }
        const path = req.url === '/' ? '/index.html' : req.url
        if (!['GET', 'HEAD'].includes(req.method) || !/^\/[\w./-]+$/.test(path) || path.includes('..')) {
            console.error('Unexpected request method or path')
            res.writeHead(400).end()
            return
        }
        if (path === '/offline' || path === '/online') {
            const site = req.headers['sec-fetch-site']
            if (site && site !== 'same-origin') {
                res.writeHead(403).end()
                return
            }
            offline = path === '/offline'
            res.writeHead(204).end()
            return
        }
        let file = join(output, path)
        if (path.startsWith('/models/')) {
            const visionAsset = path === '/models/pdfium.wasm' || /^\/models\/ocr\/(?:tesseract-core-lstm\.wasm|(?:ita|eng)\.traineddata\.gz)$/.test(path)
            if (!visionAsset && !/^\/models\/Xenova\/(?:modnet|opus-mt-en-it|paraphrase-multilingual-MiniLM-L12-v2|whisper-tiny|clip-vit-base-patch32)\/resolve\/[a-f0-9]{40}\/(?:onnx\/)?[\w-]+\.(?:json|onnx)$/.test(path)) {
                res.writeHead(400).end()
                return
            }
            file = resolve(root, path.slice('/models/'.length))
            if (existsSync(file)) {
                file = realpathSync(file)
                if (!file.startsWith(`${root}/`)) {
                    res.writeHead(403).end()
                    return
                }
            }
        }
        if (/^\/ort\/ort-wasm-simd-threaded(?:\.asyncify)?\.(?:wasm|mjs)$/.test(path)) {
            file = runtime.resolve(`onnxruntime-web/${path.slice(5)}`)
        }
        if (offline && (path.startsWith('/models/') || path.startsWith('/ort/'))) {
            res.writeHead(503).end()
            return
        }
        if (!existsSync(file) || !statSync(file).isFile()) {
            res.writeHead(404).end()
            return
        }
        const bytes = statSync(file).size
        const probe = bytes > 0 && req.headers.range === 'bytes=0-0'
        const length = probe ? 1 : bytes
        console.log(req.method, path, length)
        res.writeHead(probe ? 206 : 200, {
            'Content-Type': mime[extname(file)] ?? 'application/octet-stream',
            'Content-Security-Policy': `default-src 'self'; connect-src 'self' blob: data:; worker-src 'self' blob:; script-src 'self' 'wasm-unsafe-eval' blob:; img-src 'self' blob: data:`,
            'Cache-Control': 'no-store',
            'Content-Length': length,
            ...(probe && { 'Content-Range': `bytes 0-0/${bytes}` }),
        })
        if (req.method === 'HEAD' || !length) {
            res.end()
            return
        }
        const stream = createReadStream(file, { end: length - 1 })
        res.on('close', () => stream.destroy())
        stream.on('error', () => res.destroy()).pipe(res)
    })
    server.listen(0, '127.0.0.1', () => console.log(`http://127.0.0.1:${server.address().port}/`))
}
