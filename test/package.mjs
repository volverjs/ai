import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createReadStream, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import process from 'node:process'
import { build } from 'vite'

const app = mkdtempSync(join(tmpdir(), 'ai-consumer-'))
const run = (bin, args) => execFileSync(bin, args, { stdio: 'inherit' })
run('pnpm', ['pack', '--pack-destination', app])
const archive = readdirSync(app).find(name => name.endsWith('.tgz'))
assert(archive)
writeFileSync(join(app, 'package.json'), JSON.stringify({ type: 'module', private: true }))
run('npm', ['install', '--prefix', app, '--offline', '--ignore-scripts', '--no-audit', '--no-fund', join(app, archive)])
const deps = join(app, 'node_modules')
assert(!existsSync(join(deps, 'vue')) && !existsSync(join(deps, '@huggingface/transformers')) && !existsSync(join(deps, 'eld')))
assert(existsSync(join(deps, '@volverjs/ai/public/licenses/eld.txt')))
const entry = join(app, 'check.ts')
const check = () => run('tsc', ['--ignoreConfig', '--strict', '--module', 'esnext', '--moduleResolution', 'bundler', '--target', 'es2022', '--noEmit', entry])
const core = `import { Embedding, LanguageDetector, SemanticSearch, Transcription, Translator, RemoveBackground, formatTranscript, getLanguageDetectionCapabilities, getTranslationCapabilities, models, startMicrophone } from '@volverjs/ai'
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
const image: Blob = (await new RemoveBackground().predict('blob:local')).output
const revision: string = models['Xenova/modnet'].revision`
writeFileSync(entry, core)
check()
symlinkSync(realpathSync('node_modules/vue'), join(deps, 'vue'), 'junction')
writeFileSync(entry, `${core}
import { useEmbedding, useLanguageDetector, useMicrophone, useSemanticCombobox, useSemanticSearch, useTranscription, useTranslator, useRemoveBackground } from '@volverjs/ai/vue'
import { ref } from 'vue'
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
const url: string | undefined = useRemoveBackground().predict(ref('blob:local')).resultUrl.value`)
check()
const precompile = process.argv[2] === '--browser' && process.argv[4] === '--precompile'
writeFileSync(join(app, 'index.html'), `<!doctype html><meta charset="utf-8"><button id="recovery">Test interrupted loading first</button> <button id="native">Test native</button> <button id="detect">Detect and translate</button> <label>English speech <input type="file" accept="audio/*" id="audio"></label> <button id="transcribe">Test transcription</button> <button id="wasm">Test WASM</button> <button id="webgpu">Test GPU</button> <button id="concurrent">Test concurrent canvas</button> <button id="semantic">Test semantic search</button> <button id="bench100">Benchmark 100</button> <button id="bench1000">Benchmark 1000</button> <button id="bench10000">Benchmark 10000</button> <button id="restore">Test IndexedDB 10000</button> ${precompile ? '<button id="precompiled">Test precompiled index</button>' : ''}<output></output><pre></pre><script type="module" src="/browser.mjs"></script>`)
writeFileSync(join(app, 'browser.mjs'), readFileSync(new URL('./browser.mjs', import.meta.url)))
writeFileSync(join(app, 'search-sample.json'), readFileSync(new URL('./fixtures/search-sample.json', import.meta.url)))
writeFileSync(join(app, 'search-catalog.json'), readFileSync(new URL('./fixtures/search-catalog.json', import.meta.url)))
writeFileSync(join(app, 'searchBenchmark.mjs'), readFileSync(new URL('./searchBenchmark.mjs', import.meta.url)))
await build({ root: app, configFile: false, logLevel: 'warn' })
const output = join(app, 'dist')
const assets = readdirSync(join(output, 'assets'))
for (const name of ['translator', 'removeBackground', 'embedding', 'languageDetector', 'transcription']) {
    const worker = assets.find(file => file.startsWith(`${name}-`) && file.endsWith('.js'))
    assert(worker, `Missing ${name} worker`)
    assert(statSync(join(output, 'assets', worker)).size < 2_000_000, 'Unexpected inline model or WASM binary')
}
console.log('PASS: independent core types, Vue types, Vite bundle and worker assets')

if (process.argv[2] === '--browser') {
    const mirror = process.argv[3]
    assert(mirror && statSync(mirror, { throwIfNoEntry: false })?.isDirectory(), 'Pass a local model mirror as the last argument')
    const root = realpathSync(mirror)
    if (precompile) {
        const { corpus } = await import('./searchBenchmark.mjs')
        const support = JSON.parse(readFileSync(join(app, 'search-sample.json'), 'utf8'))
        const catalog = JSON.parse(readFileSync(join(app, 'search-catalog.json'), 'utf8'))
        const { SemanticSearch } = await import('@volverjs/ai')
        const { searchEncoder } = await import('../scripts/searchEncoder.mjs')
        const source = searchEncoder(root)
        try {
            const index = new SemanticSearch(source)
            await index.index(corpus(support, catalog, 10000).items, { id: 'id', fields: ['title', 'description'] })
            writeFileSync(join(output, 'products.vvai'), new Uint8Array(await index.exportIndex()), { flag: 'wx', mode: 0o600 })
        }
        finally {
            await source.dispose()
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
            if (!/^\/models\/Xenova\/(?:modnet|opus-mt-en-it|paraphrase-multilingual-MiniLM-L12-v2|whisper-tiny)\/resolve\/[a-f0-9]{40}\/(?:onnx\/)?[\w-]+\.(?:json|onnx)$/.test(path)) {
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
