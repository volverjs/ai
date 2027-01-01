import { Embedding, formatTranscript, getInferenceCapabilities, getTranslationCapabilities, ImageEmbedding, ImageSearch, LanguageDetector, models, Ocr, prepareDocument, RemoveBackground, SemanticSearch, Transcription, Translator } from '@volverjs/ai'
import { DocumentReader } from '@volverjs/ai/documents'
import catalog from './search-catalog.json'
import sample from './search-sample.json'
import { benchmark, corpus } from './searchBenchmark.mjs'

const pair = { from: 'en', to: 'it' }
const model = 'Xenova/opus-mt-en-it'
const mirror = { modelBaseUrl: '/models/', wasmBaseUrl: '/ort/' }
const output = document.querySelector('pre')
const report = message => output.textContent += `${JSON.stringify(message)}\n`
const check = (condition, message) => {
    if (!condition) {
        throw new Error(message)
    }
}

const visual = async () => {
    const encoder = new ImageEmbedding({ ...mirror, fit: 'contain' })
    const index = new ImageSearch(encoder)
    try {
        const canvas = new OffscreenCanvas(384, 256)
        const context = canvas.getContext('2d')
        const items = []
        for (const id of ['red', 'blue', 'green']) {
            context.fillStyle = 'white'
            context.fillRect(0, 0, canvas.width, canvas.height)
            context.fillStyle = id
            context.fillRect(107, 43, 170, 170)
            items.push({ id, photo: await canvas.convertToBlob() })
        }
        await index.index(items, { id: 'id', image: 'photo' })
        check(encoder.visionReady && !encoder.textReady, 'Unexpected CLIP initialization')
        check((await index.search(items[0].photo))[0].id === 'red', 'Image lookup failed')
        check((await index.search('a blue square on a white background'))[0].id === 'blue', 'Text lookup failed')
        report({ visual: 'passed' })
    }
    finally {
        encoder.terminate()
    }
}

const translate = async (engine) => {
    const translator = new Translator(engine === 'native' ? { ...pair, provider: engine } : { ...pair, ...mirror, model, provider: engine })
    try {
        const start = performance.now()
        const { output: text } = await translator.translate('Good morning!')
        check(/buon\s*giorno|buona\s*giornata/i.test(text), `Unexpected translation: ${text}`)
        report({ engine, text, ms: Math.round(performance.now() - start) })
        const controller = new AbortController()
        const job = translator.translate('Please stop this translation.', {
            signal: controller.signal,
            onUpdate: () => controller.abort(),
        })
        if (engine === 'native') {
            // Native translation has no streaming updates. Let the ready session dispatch first.
            await Promise.resolve()
            controller.abort()
        }
        check(await job.then(() => false, error => error.name === 'AbortError'), 'Expected cancellation')
        check((await translator.translate('Thank you!')).output.toLowerCase().includes('grazie'), 'Retry failed')
    }
    finally {
        translator.terminate()
    }
}

const detectAndTranslate = async () => {
    const detector = new LanguageDetector({ provider: 'local' })
    const translator = new Translator({ model, ...mirror })
    try {
        await detector.init()
        const { output } = await detector.detect('Il viaggio in treno è stato molto piacevole.')
        check(output[0]?.detectedLanguage === 'it', 'Local detection failed')
        const ambiguous = translator.translate('123', { from: detector, to: 'it' })
        check(await ambiguous.then(() => false, error => error instanceof RangeError), 'Expected manual source selection')
        check(!translator.ready, 'Unexpected translation model initialization')
        const { output: text } = await translator.translate('Good morning, how are you?', { from: detector, to: 'it' })
        check(/buon\s*giorno/i.test(text), `Unexpected translation: ${text}`)
        report({ detected: output[0].detectedLanguage, text })
    }
    finally {
        translator.terminate()
        detector.terminate()
    }
}

const transcribe = async () => {
    const file = document.querySelector('#audio').files?.[0]
    check(file, 'Select a local English speech sample first')
    const speech = new Transcription({ ...mirror, model: 'Xenova/whisper-tiny' })
    try {
        const { output } = await speech.transcribe(file, { language: 'en' })
        check(output.text && output.segments.length, 'Expected speech with timestamps')
        check(output.segments.every(s => s.start >= 0 && s.start < s.end && s.end <= output.duration), 'Invalid timestamps')
        check(formatTranscript(output, 'vtt').startsWith('WEBVTT') && formatTranscript(output, 'srt').includes('-->'), 'Missing subtitles')
        report({ duration: output.duration, segments: output.segments.length })
    }
    finally {
        speech.terminate()
    }
}

const remove = async (device) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 256
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = 'skyblue'
    ctx.fillRect(0, 0, 256, 256)
    ctx.fillStyle = 'navy'
    ctx.fillRect(65, 130, 126, 126)
    ctx.fillStyle = 'tan'
    ctx.beginPath()
    ctx.arc(128, 82, 54, 0, Math.PI * 2)
    ctx.fill()
    const url = URL.createObjectURL(await new Promise(resolve => canvas.toBlob(resolve)))
    const processor = new RemoveBackground({ ...mirror, device })
    try {
        const start = performance.now()
        const { output: blob } = await processor.predict(url, { type: 'image/png' })
        const image = await createImageBitmap(blob)
        check(image.width === canvas.width && image.height === canvas.height, 'Invalid output dimensions')
        ctx.clearRect(0, 0, 256, 256)
        ctx.drawImage(image, 0, 0)
        image.close()
        const pixels = ctx.getImageData(0, 0, 256, 256).data
        check(pixels.some((value, i) => i % 4 === 3 && value < 255), 'Missing alpha mask')
        report({ device, bytes: blob.size, ms: Math.round(performance.now() - start) })
    }
    finally {
        URL.revokeObjectURL(url)
        processor.terminate()
    }
}

const ocr = async () => {
    const source = document.createElement('canvas')
    source.width = 800
    source.height = 480
    const context = source.getContext('2d')
    const png = () => new Promise(resolve => source.toBlob(resolve))
    const blank = await png()
    context.fillStyle = '#162e37'
    context.font = '76px Arial, sans-serif'
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    for (const [language, lines] of [['it', ['Nuovo orario', 'Lunedì 9:30']], ['en', ['OPEN TODAY']]]) {
        context.clearRect(0, 0, 800, 480)
        lines.forEach((text, i) => context.fillText(text, 400, 190 + i * 100))
        const image = await png()
        const reader = new Ocr({ language, assetBaseUrl: '/models/ocr' })
        try {
            await reader.init()
            const abort = new AbortController()
            const first = reader.recognize(image, { signal: abort.signal })
            await Promise.resolve()
            abort.abort()
            check(await first.then(() => false, cause => cause.name === 'AbortError'), 'Expected OCR abort')
            const { output } = await reader.recognize(image)
            check(output.text === lines.join('\n'), 'Unexpected OCR text')
            check(output.words.length === lines.length * 2 && output.confidence > 0, 'Missing OCR word boxes')
            const sideways = document.createElement('canvas')
            sideways.width = source.height
            sideways.height = source.width
            const rotated = sideways.getContext('2d')
            rotated.translate(sideways.width, 0)
            rotated.rotate(Math.PI / 2)
            rotated.drawImage(source, 0, 0)
            const photo = await new Promise(resolve => sideways.toBlob(resolve))
            const upright = await reader.recognize(photo, { rotation: 270 })
            check(upright.output.text === output.text && upright.output.width === source.width && upright.output.height === source.height, 'Incorrect OCR rotation')
            const page = await prepareDocument(image, { enhance: true, corners: [
                { x: 0.05, y: 0.1 },
                { x: 0.95, y: 0.1 },
                { x: 0.95, y: 0.9 },
                { x: 0.05, y: 0.9 },
            ] })
            const cropped = await reader.recognize(page)
            check(cropped.output.text === output.text && cropped.output.width === 720 && cropped.output.height === 384, 'Incorrect document scan')
            const empty = await reader.recognize(blank)
            check(empty.output.text === '' && empty.output.confidence === null, 'Expected empty OCR result')
            report({ language, words: output.words.length, confidence: output.confidence })
        }
        finally {
            reader.terminate()
        }
    }
}

const concurrent = async () => {
    const target = document.createElement('canvas')
    const processor = new RemoveBackground({ ...mirror, device: 'wasm' })
    const urls = []
    document.body.append(target)
    try {
        await processor.init({ canvas: target })
        for (const size of [256, 128, 64]) {
            const source = document.createElement('canvas')
            source.width = source.height = size
            source.getContext('2d').fillRect(0, 0, size, size)
            urls.push(URL.createObjectURL(await new Promise(resolve => source.toBlob(resolve))))
        }
        const controller = new AbortController()
        const cancelled = processor.predict(urls[0], { signal: controller.signal })
        await Promise.resolve()
        controller.abort()
        check(await cancelled.then(() => false, error => error.name === 'AbortError'), 'Expected image cancellation')
        const results = await Promise.all([
            processor.predict(urls[0]),
            processor.predict(urls[1], { refineEdges: true }),
            processor.predict(urls[2], { render: false }),
        ])
        const sizes = await Promise.all(results.map(async ({ output }) => {
            const image = await createImageBitmap(output)
            const size = image.width
            image.close()
            return size
        }))
        check(sizes.join() === '256,128,64', 'Unexpected concurrent blob sizes')
        // Presentation of the transferred surface can follow delivery of the result.
        const deadline = performance.now() + 3000
        while (target.width !== 128 && performance.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 25))
        }
        check(target.width === 128 && target.height === 128, `Unexpected canvas dimensions: ${target.width}x${target.height}`)
        const example = document.createElement('canvas')
        example.width = 120
        example.height = 96
        const context = example.getContext('2d')
        context.fillStyle = 'rgba(0, 0, 0, 0.5)'
        context.fillRect(0, 0, 60, 96)
        const photo = await new Promise(resolve => example.toBlob(resolve))
        const batch = []
        for await (const { index, output } of processor.predictBatch([photo, photo], { refineEdges: true })) {
            check(index === batch.length && output.type === 'image/png', 'Unexpected batch result')
            const image = await createImageBitmap(output)
            check(image.width === 120 && image.height === 96, 'Unexpected batch size')
            context.clearRect(0, 0, 120, 96)
            context.drawImage(image, 0, 0)
            image.close()
            const data = context.getImageData(0, 0, 120, 96).data
            check(data.every((value, i) => i % 4 !== 3 || value <= (Math.floor(i / 4) % 120 < 60 ? 128 : 0)), 'Increased source alpha')
            batch.push(output.size)
        }
        check(batch.length === 2 && target.width === 128 && target.height === 128, 'Batch changed the canvas')
        report({ sizes, canvas: target.width, batch })
    }
    finally {
        processor.terminate()
        target.remove()
        for (const url of urls) {
            URL.revokeObjectURL(url)
        }
    }
}

const recover = async () => {
    const translator = new Translator({ ...pair, ...mirror, model })
    try {
        await fetch('/offline')
        const failed = await translator.init().then(() => false, () => true)
        check(failed, 'Run the recovery check first on a fresh fixture origin')
        await fetch('/online')
        const controller = new AbortController()
        const first = translator.init({ signal: controller.signal, onProgress: () => controller.abort() })
        const second = translator.init()
        check(await first.then(() => false, error => error.name === 'AbortError'), 'Expected cancellation during download')
        await second
        check((await translator.translate('Thank you!')).output.toLowerCase().includes('grazie'), 'Retry after interrupted loading failed')
    }
    finally {
        translator.terminate()
        await fetch('/online')
    }
}

const semantic = async (count) => {
    const embedding = new Embedding({ ...mirror, model: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2' })
    const index = new SemanticSearch(embedding)
    const status = document.querySelector('output')
    try {
        const data = count ? corpus(sample, catalog, count) : sample
        const start = performance.now()
        await embedding.init()
        const loadMs = performance.now() - start
        const result = await benchmark(index, data, {
            onIndexProgress: ({ processed, total }) => {
                status.textContent = `${processed}/${total} indexed`
            },
        })
        report({ loadMs, ...result })
        check(result.vectorBytes === data.items.length * 384 * 4, 'Unexpected vector size')
        check(result.results.hybrid.hit3 >= data.queries.length / 2, 'Unexpected hybrid retrieval quality')
        index.clear()
        check(index.size === 0, 'Index still holds records')
    }
    finally {
        embedding.terminate()
    }
}

const restore = async () => {
    const embedding = new Embedding({ ...mirror, model: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2' })
    const cache = { cacheKey: `benchmark-${crypto.randomUUID()}` }
    const original = new SemanticSearch(embedding, cache)
    const restored = new SemanticSearch(embedding, cache)
    const { items } = corpus(sample, catalog, 10000)
    const status = document.querySelector('output')
    const options = { id: 'id', fields: ['title', 'description'] }
    try {
        await embedding.init()
        const start = performance.now()
        await original.index(items, {
            ...options,
            onIndexProgress: ({ processed, total }) => {
                status.textContent = `${processed}/${total} indexed`
            },
        })
        const writeMs = performance.now() - start
        const query = catalog.queries[0].text
        const before = await original.search(query, { mode: 'hybrid', topK: 3 })
        original.clear()
        const then = performance.now()
        await restored.index(items, options)
        const restoreMs = performance.now() - then
        check(restored.cacheHit, 'Expected a persisted snapshot')
        const after = await restored.search(query, { mode: 'hybrid', topK: 3 })
        check(JSON.stringify(before) === JSON.stringify(after), 'Ranking changed after restoring the index')
        report({ writeMs, restoreMs, count: items.length, vectorBytes: restored.vectorBytes })
    }
    finally {
        embedding.terminate()
        await restored.clearCache()
    }
}

const precompiled = async () => {
    const embedding = new Embedding({ ...mirror, model: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2' })
    const index = new SemanticSearch(embedding)
    const { items, queries } = corpus(sample, catalog, 10000)
    try {
        const response = await fetch('/products.vvai')
        check(response.ok, 'Expected a precompiled index')
        const data = await response.arrayBuffer()
        const start = performance.now()
        await index.importIndex(data, items, { id: 'id', fields: ['title', 'description'] })
        const importMs = performance.now() - start
        const exact = await index.search('AX-204', { mode: 'keyword' })
        check(!embedding.ready && index.indexStats.reused === items.length && exact[0]?.id === 'router', 'Unexpected inference or broken keyword index')
        let hits = 0
        for (const { text, expected } of queries) {
            const matches = await index.search(text, { mode: 'hybrid', topK: 3 })
            hits += Number(matches.some(hit => hit.id === expected))
        }
        check(hits >= queries.length / 2, 'Unexpected cross-runtime retrieval quality')
        const products = new SemanticSearch(embedding)
        await products.index(catalog.items, { id: 'id', fields: ['title', 'description'] })
        const rankings = []
        for (const phrase of ['lampada per leggere', 'Lampada per leggere', 'LAMPADA PER LEGGERE']) {
            const matches = await products.search(phrase, { mode: 'hybrid', topK: 5 })
            rankings.push(matches.map(hit => hit.id))
        }
        products.clear()
        check(rankings.every(ids => JSON.stringify(ids) === JSON.stringify(rankings[0])), 'Keyboard capitalization changed the ranking')
        check(rankings[0].slice(0, 2).includes('lamp') && rankings[0].slice(0, 2).includes('lamp-pro'), 'Expected both reading lamps first')
        const then = performance.now()
        await index.update({ upsert: [{ ...items[0], title: 'New AX-20100' }] })
        const updateMs = performance.now() - then
        check(index.indexStats.encoded === 1 && index.indexStats.reused === items.length - 1, 'Expected one new vector')
        check((await index.search('AX-20100', { mode: 'keyword' }))[0]?.id === items[0].id, 'Stale product after update')
        report({ bytes: data.byteLength, importMs, updateMs, hits, queries: queries.length, ...index.indexStats })
    }
    finally {
        index.clear()
        embedding.terminate()
    }
}

const run = async (name) => {
    const buttons = document.querySelectorAll('button')
    for (const button of buttons) {
        button.disabled = true
    }
    try {
        if (name === 'recovery') {
            await recover()
        }
        else if (name === 'native') {
            await translate('native')
        }
        else if (name === 'detect') {
            await detectAndTranslate()
        }
        else if (name === 'transcribe') {
            await transcribe()
        }
        else if (name === 'ocr') {
            await ocr()
        }
        else if (name === 'pdf') {
            const pdf = new DocumentReader({ assetBaseUrl: '/models/', ocr: 'auto', language: 'en' })
            const file = document.querySelector('#document').files?.[0]
            for await (const page of pdf.read(file, { preview: true })) {
                check(page.preview.length === page.width * page.height * 4, 'Invalid page raster')
                report({ page: page.number, source: page.source, blocks: page.blocks.length })
            }
        }
        else if (name === 'concurrent') {
            await concurrent()
        }
        else if (name === 'restore') {
            await restore()
        }
        else if (name === 'precompiled') {
            await precompiled()
        }
        else if (name === 'visual') {
            await visual()
        }
        else if (name === 'semantic' || name.startsWith('bench')) {
            await semantic(name === 'semantic' ? undefined : Number(name.slice(5)))
        }
        else {
            if (name === 'wasm') {
                await translate('transformers')
            }
            await remove(name)
        }
        report({ passed: name })
    }
    catch (error) {
        report({ failed: name, error: String(error), stack: error.stack?.slice(0, 350) })
    }
    finally {
        for (const button of buttons) {
            button.disabled = false
        }
        document.querySelector('output').textContent = ''
    }
}
for (const button of document.querySelectorAll('button')) {
    button.onclick = () => run(button.id)
}
report({ browser: navigator.userAgent, opus: models[model].revision, modnet: models['Xenova/modnet'].revision })
report(await getTranslationCapabilities({ ...pair, provider: 'native' }))
report(await getInferenceCapabilities('Xenova/modnet'))
