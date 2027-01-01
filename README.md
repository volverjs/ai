<div align="center">

[![volverjs](public/volverjs-ai-reduced.svg)](https://volverjs.github.io/ai)

## @volverjs/ai

`ai` `transformers.js` `translation` `offline` `web worker`\
`remove background` `offscreen canvas`

[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=volverjs_ai&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=volverjs_ai) [![Maintainability Rating](https://sonarcloud.io/api/project_badges/measure?project=volverjs_ai&metric=sqale_rating)](https://sonarcloud.io/summary/new_code?id=volverjs_ai) [![Security Rating](https://sonarcloud.io/api/project_badges/measure?project=volverjs_ai&metric=security_rating)](https://sonarcloud.io/summary/new_code?id=volverjs_ai)

<br>

maintained with ❤️ by

<br>

[![8 Wave](public/8wave.svg)](https://8wave.it)

<br>

</div>

## Get Started
Volver AI scans documents, reads printed text, removes image backgrounds, detects languages, translates text, transcribes audio, generates embeddings and searches local collections in the browser. OCR runs in a dedicated Tesseract worker. Translation can use the [browser Translator API](https://developer.mozilla.org/en-US/docs/Web/API/Translator) or a local [Transformers.js](https://huggingface.co/docs/transformers.js) worker. The TypeScript API works without Vue. Vue 3 composables are available from `@volverjs/ai/vue`.

> [!IMPORTANT]
> The MIT license covers the library code, not the models. [NLLB](https://huggingface.co/Xenova/nllb-200-distilled-600M) is CC BY-NC 4.0. Commercial use of [RMBG-1.4](https://huggingface.co/briaai/RMBG-1.4) requires a separate BRIA agreement. Neither is loaded by default. See [migration and model catalog](#migration-and-model-catalog).
>
> Inference runs locally. The first run may fetch model weights and runtime assets from external hosts. Remote image URLs also require network access. The [quantized NLLB encoder and decoder](https://huggingface.co/Xenova/nllb-200-distilled-600M/tree/main/onnx) total about 895 MB. Start loading only after the user opts in.

- [Install](#install)
- [Model initialization](#model-initialization)
- [Download progress](#download-progress)
- [Cancellation and cleanup](#cancellation-and-cleanup)
- [Roadmap](#roadmap)
- [Semantic search](#semantic-search)
- [Visual search](#visual-search)
- [Embeddings and search in Node.js](#embeddings-and-search-in-nodejs)
- [Language detection](#language-detection)
- [Translation and language detection in Node.js](#translation-and-language-detection-in-nodejs)
- [OCR and transcription in Node.js](#ocr-and-transcription-in-nodejs)
- [Audio transcription](#audio-transcription)
- [Image OCR](#image-ocr)
- [PDF documents](#pdf-documents)
- [Background removal in Node.js](#background-removal-in-nodejs)
- [Translator](#translator)
  - [Choose a model](#choose-a-model)
  - [Translate text](#translate-text)
  - [Listen updates](#listen-updates)
  - [Vue.js](#vuejs)
- [Remove Background](#remove-background)
  - [Process an image](#process-an-image)
  - [Process a batch](#process-a-batch)
  - [Canvas](#canvas)
  - [Vue.js](#vuejs-1)

### Install

Add the library to your project using your favorite package manager.

```bash
# pnpm
pnpm add @volverjs/ai

# yarn
yarn add @volverjs/ai

# npm
npm i -s @volverjs/ai
```

Then you can import and instantiate the AI functionality you need.

```typescript
import { RemoveBackground, Translator } from '@volverjs/ai'

const translator = new Translator({ model: 'Xenova/opus-mt-en-it' })
const removeBackground = new RemoveBackground({ model: 'Xenova/modnet' })
```

Use `Xenova/modnet` for human portraits (the default) and `BritishWerewolf/U-2-Netp` for a prominent product, vehicle or pet. The library does not choose a model by inspecting the picture.

These examples use a dedicated [Web Worker](https://developer.mozilla.org/en-US/docs/Web/API/Worker) per instance. Reuse an instance to avoid loading the same model into memory multiple times. Native translation does not create a worker.

### Model initialization

For Transformers.js, `init()` loads the model from the browser cache or [Hugging Face Hub](https://huggingface.co/docs/hub/index). Calls made while it loads share the same initialization attempt.

```typescript
await translator.init()
```

Otherwise the model is initialized automatically when you call any method that requires the model to be loaded.

### Download progress

Each caller can supply a progress handler, even while another caller is loading the model.

```typescript
await translator.init({
    onProgress: ({ file, progress }) => {
        console.log(`Download progress of ${file} is ${progress}%`)
    }
})
```

### Cancellation and cleanup

Pass an `AbortSignal` to `init`, `translate` or `predict`. For example, connect a cancel button to `controller.abort()` while processing a request:

```typescript
const controller = new AbortController()
const task = translator.translate('Good morning', {
    from: 'eng_Latn',
    to: 'ita_Latn',
    signal: controller.signal
})

try {
    const { output } = await task
    console.log(output)
}
catch (error) {
    if (!controller.signal.aborted) {
        throw error
    }
}
```

- Aborting rejects that caller's promise with the signal's reason (`AbortError` by default). Other callers and a shared model download continue. Stopping inference is cooperative: GPU work already in progress may still finish.
- A failed model load rejects all its waiters. Call `init()` again to retry. An individual inference error only rejects that request.
- Call `terminate()` to release a worker you own. Termination and worker crashes reject pending calls and close the instance. Use a new instance after that.
- Vue handles inference rejections in the composable. `execute()` resolves to `undefined` on failure or cancellation. Check `error` for an inference failure and `initError` for a model load failure. `cancel()` does not set `isError`. The promise from an explicit `init()` still rejects.

## Semantic search

Use a multilingual embedding model to search short records locally. The first inference downloads about 135 MB of weights and tokenizer files plus the runtime unless cached. Ask the user before loading the model. A precompiled index supports keyword search without downloading it.

```typescript
import { Embedding, SemanticSearch } from '@volverjs/ai'

const encoder = new Embedding({ model: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2' })
const index = new SemanticSearch<{ id: number, title: string }>(encoder)
try {
    await index.index([
        { id: 1, title: 'Rimborso di un ordine' },
        { id: 2, title: 'Cambiare la password' }
    ], { id: 'id', fields: ['title'] })
    const hits = await index.search('How do I get my money back?', {
        mode: 'hybrid',
        semanticWeight: 0.65,
        topK: 1
    })
    console.log(hits[0]?.item.title)
    const { semantic, keyword, hybrid } = await index.compare('rimborso')
}
finally {
    index.clear()
    encoder.terminate()
}
```

`search` defaults to semantic matching. Choose `mode: 'keyword'` for exact terms and identifiers or `mode: 'hybrid'` to blend cosine similarity and weighted term coverage before ranking. `semanticWeight` ranges from 0 to 1 (default 0.65). `compare` returns all three rankings with one query embedding. Only selected fields participate, so include the ID column explicitly to search it.

By default `queryNormalization: 'auto'` handles keyboard capitalization and extra whitespace while preserving codes such as `AX-204` and names with internal capitals such as `iPhone`. Choose `'preserve'` for case-sensitive input or `'lowercase'` to fold every word. `search`, `compare` and `useSemanticCombobox` accept the same policy. Changing it does not require reindexing.

Call `index` again with the complete collection, or pass only changed records to `await index.update({ upsert: changed, remove: deletedIds })`. Both reuse unchanged vectors. `index.indexStats` reports how many records were encoded or reused. `await index.exportIndex()` produces a portable binary file. Use `await index.importIndex(bytes, records, { id: 'id', fields: ['title'] })` to load it without document inference. The file contains fingerprints and vectors, not the original records. Treat it as sensitive.

A failed or cancelled rebuild keeps the previous index intact. The default index is memory-only. Pass `{ cacheKey: 'help-articles' }` as the second constructor argument to opt into IndexedDB and call `await index.clearCache()` to delete the snapshot. Vue applications can use `useEmbedding` and `useSemanticSearch` from `@volverjs/ai/vue`. See [the API guide](docs/contents/semantic-search.md) for cancellation, scoring and ownership. Run `pnpm dev:docs` and open **Examples > Semantic search** to compare the rankings on a local JSON or CSV file.

## Visual search

Experimental in 0.9.0. `ImageEmbedding` projects a local image or a short English description into the same 512-dimensional CLIP space. `ImageSearch` ranks an image catalog by cosine similarity, without reading filenames or captions. Image and text models load separately on first use. Neither is required for ordinary text search or background removal.

```typescript
import { ImageEmbedding, ImageSearch } from '@volverjs/ai'

async function findSimilar(files: File[], query: Blob | string) {
    const encoder = new ImageEmbedding({ fit: 'contain', background: '#ffffff' })
    const search = new ImageSearch<{ id: number, photo: File }>(encoder)
    try {
        await search.index(files.map((photo, id) => ({ id, photo })), { id: 'id', image: 'photo' })
        return await search.search(query, { topK: 5 })
    }
    finally {
        encoder.terminate()
    }
}
```

`cover` (default) crops the center square. `contain` preserves the full frame and fills the margins with `background` (a six-digit hex color, white by default). Transparent source pixels stay on neutral gray. Use the same fit and padding when building and importing an index, even for text-only queries. Compare both options in **Examples > Visual search**. See the [product photo benchmark](test/VISUAL_SEARCH.md) for the trade-offs.

Pass a local image to `findSimilar(files, photo)` or use an English description such as `findSimilar(files, 'a blue triangle on a white background')`. Ask before downloading the vision weights (89.1 MB), text weights (64.5 MB), tokenizer and WebAssembly runtime. In Node use `@volverjs/ai/node`, a trusted local mirror and encoded bytes instead of Blobs. See the [guide](docs/contents/visual-search.md) for portable indexes, limitations and the [regression checks](test/RELEASE.md#090-visual-search-experiment). The [upstream model card](https://huggingface.co/openai/clip-vit-base-patch32) describes a research model and lists deployment, surveillance and facial recognition as out of scope.

## Embeddings and search in Node.js

Starting with 0.5.0, import `Embedding` and `SemanticSearch` from `@volverjs/ai/node`. Use ESM on Node 22.13+ in the 22 line or Node 24+. Install `@huggingface/transformers@4.3.2` in the server project and [provision a pinned MiniLM mirror](docs/contents/semantic-search.md#run-on-a-node-server). The encoder uses the local CPU and never downloads a missing model.

```typescript
import { Embedding, SemanticSearch } from '@volverjs/ai/node'

const encoder = new Embedding({ model: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2', modelPath: './models' })
const rows = [{ id: 1, title: 'Rimborso di un ordine' }, { id: 2, title: 'Cambiare la password' }]
const index = new SemanticSearch<typeof rows[number]>(encoder)
try {
    await index.index(rows, { id: 'id', fields: ['title'] })
    const hits = await index.search('forgot password', { mode: 'hybrid', topK: 1 })
    const { output } = await encoder.embed(['Order status', 'Stato ordine'])
    await index.saveIndex('./help-v1.vvai')
}
finally {
    await encoder.terminate()
}
```

In a long-running service, reuse the encoder and terminate it at shutdown. Keep a separate index per authorized dataset. Only `fields` are embedded, but `hit.item` contains the whole record. Serialize writes per index. `saveIndex` creates a **new** file in a trusted directory, never overwriting an existing name. Restore with `await index.importIndex(await readFile(path), rows, options)` using `readFile` from `node:fs/promises`. Strict import and keyword queries need neither a running model nor its native dependencies. The `.vvai` format is shared with the browser, not encrypted. Never let a client choose a path.

## Language detection

`LanguageDetector` defaults to the browser's on-device API in a secure context. Choose `provider: 'local'` for the bundled [ELD](https://github.com/nitotm/efficient-language-detector-js) worker (60 languages, Apache 2.0), or `provider: 'auto'` to prefer native detection. The probe takes no text and makes no download. Show the proposed provider and `download` (`none`, `browser` or `bundled`) before initialization. There is no cloud service.

```typescript
import { getLanguageDetectionCapabilities, LanguageDetector } from '@volverjs/ai'

const capability = await getLanguageDetectionCapabilities({ provider: 'auto' })

async function detectOnClick(text: string, signal?: AbortSignal) {
    if (!capability.provider) {
        return []
    }
    const detector = new LanguageDetector({ provider: capability.provider })
    try {
        await detector.init({ signal })
        const { output } = await detector.detect(text, { signal })
        return output
    }
    finally {
        detector.terminate()
    }
}
```

Call `init()` directly from a user gesture. `detect()` never starts initialization. The example pins the engine shown to the user. For automatic selection at initialization, `new LanguageDetector({ provider: 'auto', allowFallback: true })` can use ELD only for a missing or unavailable native API. There is no fallback after a known policy block, timeout, cancellation or error.

ELD scores up to 1,000 UTF-16 code units in a dedicated worker and returns up to three `{ detectedLanguage, confidence }` candidates or `[]`. Scores are not probabilities. Review `resolveTranslationPair(output, { to: 'it' })` before binding a native pair. For an approved model, pass an initialized detector to `translator.translate(text, { from: detector, to: 'it' })`. Ambiguous or unsupported pairs require manual selection. The translator does not own the detector or share its download consent. See [detection and translation](docs/contents/translator.md#detect-the-source-language).

In Vue, `useLanguageDetector()` from `@volverjs/ai/vue` exposes `init().promise`, `isReady`, `progress`, `initError`, `detect(text)`, `result`, `error`, `cancel()` and `reset()`. `result.value` contains the latest prediction array. With `{ global: true }`, scopes share the session but not their results. Cancelling a caller does not cancel shared initialization. The last scope releases the session.

## Translation and language detection in Node.js

Starting with 0.5.0, import `Translator` and `LanguageDetector` from `@volverjs/ai/node`. Use ESM on Node 22.13+ in the 22 line or Node 24+. Detection works on its own with the bundled 60-language ELD database, no native dependencies or model download. Translation requires `@huggingface/transformers@4.3.2` and a [verified local OPUS mirror](docs/contents/translator.md#run-on-a-node-server).

```typescript
import { LanguageDetector, Translator } from '@volverjs/ai/node'

const detector = new LanguageDetector()
const translator = new Translator({
    model: 'Xenova/opus-mt-it-en',
    modelPath: './models',
    glossary: { 'Cod. articolo': 'Item code' }
})
try {
    const { output } = await translator.translate('Il viaggio in treno è stato molto piacevole.', {
        from: detector,
        to: 'en'
    })
}
finally {
    await Promise.all([translator.terminate(), detector.terminate()])
}
```

The selected model fixes the direction. Use `Xenova/opus-mt-en-it` for English to Italian. Omit `from` to trust the configured direction, or pass a detector to **check** it. Uncertain or incompatible input rejects before translation. To inspect the candidates separately, call `await detector.detect(text)`. For a service, reuse instances and terminate them at shutdown. Send short passages, up to 4,096 UTF-8 bytes per call; split on `ERR_AI_TOKEN_LIMIT`. Inference is local to your server, not a silent fallback from the browser.

## OCR and transcription in Node.js

The Node APIs in 0.5.0 accept image and WAV bytes, not URLs or filenames. Use the `@volverjs/ai/node` entry on Node 22.13+ in the 22 line or Node 24+. Install `sharp@0.35.6` for [OCR](docs/contents/ocr.md#run-on-a-node-server) and `@huggingface/transformers@4.3.2` for [Whisper transcription](docs/contents/transcription.md#run-on-a-node-server). Provision the pinned assets before running this example. Each task works without the other task's direct peer.

```typescript
import { readFile } from 'node:fs/promises'
import { formatTranscript, Ocr, Transcription } from '@volverjs/ai/node'

const reader = new Ocr({ language: 'it', modelPath: './models' })
const speech = new Transcription({ model: 'Xenova/whisper-tiny', modelPath: './models' })
try {
    const { output: page } = await reader.recognize(await readFile('page.png'), { layout: 'block' })
    const { output: transcript } = await speech.transcribe(await readFile('clip.wav'), { language: 'it-IT' })
    const subtitles = formatTranscript(transcript, 'vtt')
}
finally {
    await Promise.all([reader.terminate(), speech.terminate()])
}
```

`page` contains recognized text, confidence and word boxes in the oriented image. OCR supports printed Italian and English. Audio can also be a normalized mono `Float32Array` at 16 kHz. For WAV, use PCM16 or float32, mono or stereo, from 8 to 48 kHz. Convert other formats before calling the library. Text detection does not identify a spoken language. Review both outputs before using them. For long clips, allow a longer `timeoutMs` and check `transcript.incomplete`, `transcript.repetitionDetected` and any `estimatedEnd` cues.

Reuse instances in a service. Each starts a separate child on first use, verifies its local assets and performs inference on the server CPU. Limit uploads before buffering and never take file paths, model directories or runtime options from an untrusted request. Server processing transfers any client input to your server.

## Audio transcription

Transcribe a local `File`, `Blob` or mono 16 kHz `Float32Array` with multilingual Whisper Tiny in a WebAssembly worker. Audio never goes to a speech service. Request consent for about 44 MB of model assets plus WebAssembly before the first call.

```typescript
import { formatTranscript, Transcription } from '@volverjs/ai'

async function transcribeFile(file: File, signal?: AbortSignal) {
    const speech = new Transcription({ model: 'Xenova/whisper-tiny' })
    try {
        const { output } = await speech.transcribe(file, { language: 'it', signal })
        return { text: output.text, subtitles: formatTranscript(output, 'vtt') }
    }
    finally {
        speech.terminate()
    }
}
```

The spoken language is required. The demo accepts files up to 25 MiB and five minutes, or up to two minutes of microphone audio. `startMicrophone()` and `useMicrophone()` record locally without initializing Whisper. `useTranscription()` processes the clip only when requested. See the [audio guide](docs/contents/transcription.md) for recording, cancellation, local hosting and TXT, SRT or WebVTT export.

## PDF documents

Version 0.6.0 adds `@volverjs/ai/documents` for browsers, `useDocumentReader` in the Vue entry and `DocumentReader` in the Node entry. The reader requests one page at a time. By default it reads only the text layer. Explicitly enable OCR to recognize scanned pages.

```typescript
import { DocumentReader } from '@volverjs/ai/documents'

async function extract(file: File, signal: AbortSignal) {
    const reader = new DocumentReader({ language: 'it', ocr: 'auto' })
    const text = []
    for await (const page of reader.read(file, { signal })) {
        text.push({ number: page.number, source: page.source, text: page.text })
    }
    return text
}
```

In Node, import from `@volverjs/ai/node` and pass PDF bytes instead of a `File`. Before deployment run `pnpm exec volver-ai models install pdfium` and, for the example above, `pnpm exec volver-ai models install ocr-it`. Verify the local assets before making the directory read-only. PDF pages do not require Sharp or Transformers.js. See the [document guide](docs/contents/documents.md) for optional downloads, CLI usage, Vue, coordinates and limits. Compare text against the original: automatic OCR skips pages with even a single embedded letter or digit.

### Search PDF passages

Version 0.7.0 adds `reader.readPassages(input, { documentId })`. Supply a stable ID for one document revision. Results keep page numbers, exact text offsets, extraction source and any unambiguous word boxes, without storing previews. Use `createKeywordSearch` without an embedding model, or index the same passages with `SemanticSearch` for hybrid or semantic ranking. The [document search guide](docs/contents/documents.md#search-all-pages) covers citations, updates and snapshots.

### Extract structured fields

Version 0.8.0 adds `reader.readFields(input, { documentId })` for browsers and Node.js. Extract dates, currency amounts, email addresses, international phone numbers and labelled identifiers, including ISBN-13. Each candidate retains the original text, page, offsets and available word boxes. Format checks never approve a value. The [field review guide](docs/contents/documents.md#extract-structured-fields) explains how to resolve ambiguity, inspect the source and export approved fields locally. No embedding model is required.

## Image OCR

In 0.4.0, `Ocr` reads printed Italian or English from a local PNG, JPEG or WebP. Choose the language explicitly. The first call loads the Tesseract WASM runtime and just that language (about 4.5 MB for Italian or 5.8 MB for English). No GPU or Transformers.js model is required.

```typescript
import { Ocr } from '@volverjs/ai'

async function readLabel(file: File, signal: AbortSignal) {
    const reader = new Ocr({ language: 'it' })
    try {
        const { output } = await reader.recognize(file, { layout: 'block', signal })
        return output
    }
    finally {
        reader.terminate()
    }
}
```

`output` includes the text, confidence score and word boxes in oriented image pixels. Use `rotation: 90`, `180` or `270` for clockwise correction. The [OCR guide](docs/contents/ocr.md) covers `useOcr`, cancellation, reviewing text and mirroring assets. See [Vision checks](test/VISION.md) for what was tested.

Use `startCamera` or `useCamera` for a single photo without audio. `prepareDocument` crops and straightens a page from four corners, with optional grayscale contrast enhancement. These [capture and scan steps](docs/contents/ocr.md#capture-and-straighten-a-page) do not load recognition or translation models.

After review, pass the corrected text and its source language to `translateOcr` with a separately selected `Translator`. It preserves line breaks, column gaps and common numeric identifiers. The playground offers Italian to English and English to Italian with independent approval and text exports. The Vue counterpart is `useOcrTranslator`. See [translating a reading](docs/contents/ocr.md#translate-reviewed-text) for provider choice, limits and examples.

## Background removal in Node.js

Version 0.5.0 adds `@volverjs/ai/node` for servers and local scripts. Use Node 22.13+ in the 22 line or Node 24+, ESM and a platform supported by the native packages. Install the optional peers in the server project only:

```bash
ONNXRUNTIME_NODE_INSTALL=skip pnpm add @huggingface/transformers@4.3.2 sharp@0.35.6
```

For products, vehicles or pets, select `BritishWerewolf/U-2-Netp` explicitly. Omitting `model` selects `Xenova/modnet` for human portraits. Provision the [pinned model files](docs/contents/remove-background.md#run-on-a-node-server) in a trusted, read-only directory. The runtime does not fetch missing models. Input is encoded `Buffer` or `Uint8Array` data, not a path or URL.

From 0.6.1, [image input errors](docs/contents/remove-background.md#handle-image-input-errors) have a stable `code`: `ERR_AI_IMAGE_LIMIT` for known byte or pixel limits, `ERR_AI_IMAGE_ASPECT_RATIO` for incompatible model input proportions and `ERR_AI_IMAGE_INVALID` for unsupported or undecodable input. Use the same codes in the browser. Image OCR checks size and format without the model aspect-ratio restriction.

```typescript
import { readFile, writeFile } from 'node:fs/promises'
import { RemoveBackground } from '@volverjs/ai/node'

const remover = new RemoveBackground({
    model: 'BritishWerewolf/U-2-Netp',
    modelPath: './models',
    device: 'cpu',
})
try {
    const { output } = await remover.predict(await readFile('product.jpg'), { refineEdges: true })
    await writeFile('cutout.png', output, { flag: 'wx' })
}
finally {
    await remover.terminate()
}
```

For hard-edged products and vehicles, `refineEdges: true` uses the full-resolution image to reduce halos and background color spill. It is off by default. Keep the original soft matte for hair, fur or translucent objects. [Check both versions](docs/contents/remove-background.md#run-on-a-node-server) around fine details and small openings.

Version 0.6.2 adds [raw output on Node](docs/contents/remove-background.md#read-pixels-or-alpha-in-nodejs). On your active `remover`, use `await remover.predictPixels(bytes, { refineEdges: true })` instead of encoding a PNG only to decode it again. Its `output` includes `width`, `height`, `channels: 4` and an RGBA `Buffer` named `data`. If you only need transparency, use `await remover.predictMask(bytes)` for one alpha byte per pixel. Each call runs the model, so choose one. Keep `predict` or `predictBatch` when you need PNG or WebP.

Version 0.6.3 adds an optional [guide mask](docs/contents/remove-background.md#guide-a-cutout) for individual Node.js predictions. Supply one byte per oriented pixel: `0` removes it, `255` keeps the source pixel and `128` leaves it undecided. The guide applies after edge refinement. The default `feather: 0` leaves undecided pixels unchanged. Keep it at zero for thin details or images under 600 px on the long side. For larger images, [choose a radius](docs/contents/remove-background.md#choose-a-feather-radius) based on the width of the undecided band. Only use trusted guides: keeping a pixel can restore content that the model removed.

For HTTP, keep one instance per model across requests. Call `await remover.init()` at startup and `await remover.terminate()` at shutdown. Each instance uses one child process, not a browser worker. The default limit is four pending images including the active image, with a second limit of 64 MiB across encoded images and guide bytes. Map `ERR_AI_BUSY` to a temporary overload response such as HTTP 503. Set an upload limit **before** buffering the request. Server processing means the image leaves the client, not that it goes to an external inference service.

## Translator

### Translation glossaries

In 0.4.0, Italian and English calendar labels are translated locally by default. For example, `Martedì 10:45` becomes `Tuesday 10:45`. Set `calendarGlossary: false` to leave them to the engine. Supply a direction-specific `glossary` to use your own terminology with native translation, Transformers.js, Vue and OCR.

```typescript
import { Translator } from '@volverjs/ai'

const translator = new Translator({
    model: 'Xenova/opus-mt-it-en',
    from: 'it',
    to: 'en',
    glossary: { 'Codice articolo': 'Item code', 'Magazzino': 'Warehouse' },
})

const { output } = await translator.translate('Codice articolo AX-204')
// Item code AX-204
translator.terminate()
```

A fully covered request needs no model weights. Mixed input is split around the custom terms, so check the surrounding grammar. See [matching rules and limits](docs/contents/translator.md#configure-a-glossary).

### Provider selection

Transformers.js is the default engine and requires an explicit `model`. To prefer the browser API, probe a language pair first. The probe does not create sessions, load a worker or download weights.

```typescript
import { getTranslationCapabilities, Translator } from '@volverjs/ai'

const options = {
    provider: 'auto',
    from: 'en',
    to: 'it',
    model: 'Xenova/opus-mt-en-it'
} as const
const choice = await getTranslationCapabilities(options)
```

Show the proposed `choice.provider`, `choice.download` and `choice.model` before requesting consent. `provider: null` means no suitable engine. The download field distinguishes `none`, a browser-managed language pack (`browser`) and a possibly cached Transformers.js model (`model-or-cache`). The probe does not verify that custom model files exist or fit in memory.

```typescript
// Call from a user gesture after approving the fallback model.
async function translateLocally(text: string) {
    const translator = new Translator({ ...options, allowFallback: true })
    try {
        const { output } = await translator.translate(text)
        return { output, provider: translator.provider }
    }
    finally {
        translator.terminate()
    }
}
```

- `native` uses the browser API only, in a secure context. Call `init()` or `translate()` directly from a click for downloads. Native translation returns a final result without intermediate `onUpdate` events. Only Transformers.js instances expose a usable `worker`.
- `auto` checks availability again at initialization. If the browser does not answer the availability probe within five seconds, the result is `unknown` and no fallback starts. This limit does not apply to model downloads or translation. It prefers native even when a language pack must download. It only uses Transformers.js for a missing API or `unavailable` status with explicit `allowFallback: true`. Known policy blocks, probe errors, cancellation, denied permissions and runtime errors do not trigger a retry with another engine. Some policies appear as `unavailable`; pin the chosen provider if automatic fallback is inappropriate.
- `native` and `auto` bind one pair per instance. Use BCP 47 tags such as `en-US` and `it` or the supported NLLB codes. The NLLB adapter maps language and script to its own codes. Fixed OPUS pairs must match the model direction. Other custom Transformers.js models receive the supplied codes unchanged.
- `transformers` can still accept a different pair on each `translate` call. For repeated translations, reuse the instance and terminate it when finished.

### Choose a model

To keep the multilingual model from 0.0.x, select [NLLB](https://huggingface.co/Xenova/nllb-200-distilled-600M) explicitly for non-commercial use.

```typescript
import { Translator } from '@volverjs/ai'

const translator = new Translator({ model: 'Xenova/nllb-200-distilled-600M' })
```
You can change the model by passing the `model` option to the constructor. You can find a list of available models [here](https://huggingface.co/models?pipeline_tag=translation&library=transformers.js&sort=downloads).

```typescript
const translator = new Translator({
    model: 'Xenova/opus-mt-it-en'
})
```

### Translate text

To translate text, use the `translate` method passing the text to translate and the `from` and `to` options with the language codes of the source and target languages.

```typescript
const text = 'Ciao, come stai?'
const translated = await translator.translate(text, {
    from: 'ita_Latn',
    to: 'eng_Latn'
})
```

For NLLB, use one of the 202 [language tokens in the pinned tokenizer](https://huggingface.co/Xenova/nllb-200-distilled-600M/blob/261c31d1a5732c67cdd16d80e8d6088507c7ccea/special_tokens_map.json) or a matching BCP 47 tag. For example, `ko` maps to `kor_Hang`. Use the exact token for language variants that share a browser alias.

### Listen updates

During the translation process, you can get the partial translation using the `onUpdate` option.

```typescript
const text = 'How are you?'
const english = new Translator({ model: 'Xenova/opus-mt-en-it' })
const translated = await english.translate(text, {
    from: 'eng_Latn',
    to: 'ita_Latn',
    onUpdate: ({ output }) => {
        console.log(`Partial translation: ${output}`)
    }
})
```

### Vue.js

If you are using Vue.js, you can use the Composition API to create a reactive translation.

```vue
<script lang="ts" setup>
import { useTranslator } from '@volverjs/ai/vue'
import { ref } from 'vue'

const text = ref('')
const { translate } = useTranslator({ model: 'Xenova/opus-mt-en-it' })
const { result } = translate(text, {
    from: 'eng_Latn',
    to: 'ita_Latn'
})
</script>

<template>
    <input v-model="text" type="text" name="from">
    <p>{{ result }}</p>
</template>
```

> [!TIP]
> The `result` reactive property contains the partial translation during process and the final result when the translation is completed.

You can use a custom model by passing the `model` option to the `useTranslator` function.

```typescript
const { translate } = useTranslator({
    model: 'Xenova/opus-mt-it-en'
})
```

The composable accepts the same provider options. Use `execute` from a button when the browser requires a user gesture. The `provider` ref identifies the active engine once ready.

```typescript
const { translate, provider } = useTranslator({
    provider: 'native',
    from: 'en',
    to: 'it'
})
const { execute, result, cancel } = translate(undefined, { immediate: false })
```

`global: true` shares instances across scopes with matching provider, model, pair and fallback consent.

```typescript
const { translate } = useTranslator({
    model: 'Xenova/opus-mt-en-it',
    global: true
})
```

The model is initialized automatically when you use the `translate` function.
To monitor the download progress, you can use the `progress` reactive property.

```typescript
const { result, progress } = translate(text, {
    from: 'eng_Latn',
    to: 'ita_Latn'
})
watch(progress, files => console.log({ ...files }), { deep: true })
```

To initialize the model manually, you can use the `init` method.

```typescript
const { init } = useTranslator({ model: 'Xenova/opus-mt-en-it' })
const { isReady, progress } = init()
```

Below is a complete example of a Vue.js component that uses the `useTranslator` function.

```vue
<script lang="ts" setup>
import { useTranslator } from '@volverjs/ai/vue'
import { ref, watch } from 'vue'

const text = ref('')
const { translate } = useTranslator({ model: 'Xenova/opus-mt-en-it' })
const {
    // Ref<string>
    // the partial translation and the final result
    result,
    progress,
    error,
    isError,
    isLoading,
    isReady,
    promise,
    cancel,
    execute
} = translate(
    // Ref<string> | string | undefined
    // the text to translate
    text,
    {
        // the source language
        from: 'eng_Latn',
        // the target language
        to: 'ita_Latn',
        // boolean (default: true)
        // set to false to disable the first translation execution
        immediate: true,
        // number (default: 500)
        // the debounce time in milliseconds to wait before executing the translation
        debounce: 800
    }
)
</script>

<template>
    <input v-model="text" type="text" name="from">
    <p>{{ result }}</p>
</template>
```

## Remove Background

`new RemoveBackground()` uses [MODNet](https://huggingface.co/Xenova/modnet) for human portraits. For pets, vehicles and other distinct foreground subjects, try `new RemoveBackground({ model: 'BritishWerewolf/U-2-Netp' })` (4.6 MB, WebAssembly). The playground lets you run each model separately and compare both cutouts with the original. MODNet and [BRIA RMBG-1.4](https://huggingface.co/briaai/RMBG-1.4) support both WebGPU and WebAssembly. Check BRIA's license before selecting its model.

### Process an image
Pass a `File`, `Blob` or image URL string to `predict`. File and Blob inputs require 0.4.0 or later.

```typescript
import { RemoveBackground } from '@volverjs/ai'

const sourceImageURL = '/photos/product.jpg'

const removeBackground = new RemoveBackground({ model: 'BritishWerewolf/U-2-Netp' })
const result = await removeBackground.predict(sourceImageURL)
```

The URL could be a local file or a remote file. The library automatically downloads the image and processes it.

You can customize the quality and the type of the output image using the `quality` and `type` options.
The `quality` option accepts a number from 0 to 1, and the `type` option accepts the image MIME type.

```typescript
const { output: resultImageBlob } = await removeBackground.predict(sourceImageURL, {
    quality: 0.5,
    type: 'image/webp'
})
const resultImageURL = URL.createObjectURL(resultImageBlob)
```

Revoke the preview URL when finished. Use PNG or WebP to preserve transparency.

In 0.5.0 or later, pass `{ refineEdges: true }` to `predict` or `predictBatch` for hard-edged objects. The browser runs the same full-resolution filter as Node inside the image worker, with no server call or second model. The same option works with `useRemoveBackground().predict` and `predictBatch` in Vue. It is off by default. Keep the soft mask for hair, fur or translucent materials.

```typescript
const products = new RemoveBackground({ model: 'BritishWerewolf/U-2-Netp' })
try {
    const { output } = await products.predict('/photos/product.jpg', { refineEdges: true })
}
finally {
    products.terminate()
}
```

### Process a batch

In 0.4.0 or later, pass an iterable of images to `predictBatch`. Each iteration yields the zero-based `index` and the usual prediction result. Await your storage or review step inside the loop to avoid retaining every output in memory.

```typescript
async function cutouts(files: FileList, save: (index: number, png: Blob) => Promise<void>, signal: AbortSignal) {
    const remover = new RemoveBackground({ model: 'BritishWerewolf/U-2-Netp' })
    try {
        for await (const { index, output } of remover.predictBatch(files, { signal })) {
            await save(index, output)
        }
    }
    finally {
        remover.terminate()
    }
}
```

A batch never paints a canvas. It stops at the first error, on abort or when you leave the loop. Each worker now decodes one image at a time, including concurrent `predict` calls. Inputs are limited to 25 MiB, 16,777,216 pixels and 8,192 pixels per side. See [image limits and Vue batch use](docs/contents/remove-background.md#process-a-batch) and [Vision checks](test/VISION.md).

### Canvas

Bind a canvas on the first `init` or `predict` call of a fresh instance. Use a separate instance and a new canvas for a different drawing target. The worker processes the image, but the caller checks cancellation and request order before painting. Each successful request returns its own blob, even when only the latest request may paint.

```typescript
const canvas = document.getElementById('canvas') as HTMLCanvasElement
const canvasRemover = new RemoveBackground({ model: 'BritishWerewolf/U-2-Netp' })
await canvasRemover.predict(sourceImageURL, { canvas })
```

> [!TIP]
> `@volverjs/ai` uses [OffscreenCanvas](https://web.dev/articles/offscreen-canvas) for processing. If you send worker messages directly, replace the `init` canvas transfer with `render: true` on `predict`. The result includes `pixels` (`ImageData`) for your own rendering. The class handles this automatically.

### Vue.js

If you are using Vue.js, you can use the Composition API to create a reactive background removal.

```vue
<script lang="ts" setup>
import { useRemoveBackground } from '@volverjs/ai/vue'
import { ref } from 'vue'

const sourceImageURL = ref('/photos/dog.jpg')
const { predict } = useRemoveBackground({ model: 'BritishWerewolf/U-2-Netp' })
const { resultUrl } = predict(sourceImageURL)
</script>

<template>
    <img :src="sourceImageURL" alt="Source Image">
    <img v-if="resultUrl" :src="resultUrl" alt="Result Image">
</template>
```
The `resultUrl` reactive property contains the URL of the processed image. Change the `sourceImageURL` to trigger the background removal process.

To use a canvas element, pass the canvas element to the `predict` method.

```vue
<script lang="ts" setup>
import { useRemoveBackground } from '@volverjs/ai/vue'
import { ref } from 'vue'

const sourceImageURL = ref('/photos/portrait.jpg')
const canvasEl = ref<HTMLCanvasElement>()
const { predict } = useRemoveBackground({ model: 'Xenova/modnet' })
predict(sourceImageURL, {
    canvas: canvasEl
})
</script>

<template>
    <img :src="sourceImageURL" alt="Source Image">
    <canvas ref="canvasEl" />
</template>
```

By default, a new worker is created for each `useRemoveBackground` call. You can share the worker across multiple components by passing `global` option.

```typescript
const { predict } = useRemoveBackground({
    model: 'Xenova/modnet',
    global: true
})
```

`predict` initializes the model on first use. The progress ref maps each active file to a percentage.

```typescript
const { resultUrl, progress } = predict(sourceImageURL)
watch(progress, files => console.log({ ...files }), { deep: true })
```

To initialize the model manually, you can use the `init` method.

```typescript
const { init } = useRemoveBackground({ model: 'Xenova/modnet' })
const canvasEl = ref<HTMLCanvasElement>()
onMounted(() => {
    init({
        canvas: canvasEl
    })
})
```

Below is a complete example of a Vue.js component that uses the `useRemoveBackground` function.

```vue
<script lang="ts" setup>
import { useRemoveBackground } from '@volverjs/ai/vue'
import { ref, watch } from 'vue'

const sourceImageURL = ref('/photos/product.jpg')
const canvasEl = ref<HTMLCanvasElement>()
const { predict } = useRemoveBackground({ model: 'BritishWerewolf/U-2-Netp' })
const {
    // Ref<Blob | undefined>
    // the processed image blob
    result,
    // Ref<string | undefined>
    // the processed image URL
    resultUrl,
    progress,
    error,
    isError,
    isLoading,
    isReady,
    promise,
    cancel,
    execute
} = predict(
    sourceImageURL,
    {
        canvas: canvasEl,
        type: 'image/webp',
        // the quality of the output image
        quality: 0.5,
        // boolean (default: true)
        // set to false to disable the first removal execution
        immediate: true,
    }
)
</script>

<template>
    <img :src="sourceImageURL" alt="Source Image">
    <canvas ref="canvasEl" />
</template>
```

## Migration and model catalog

Changing from 0.0.x:

- **Translation:** `new Translator()` and `useTranslator()` no longer silently fetch NLLB. Pass `model` before using Transformers.js, including as a fallback. For the previous behavior use `{ model: 'Xenova/nllb-200-distilled-600M' }` where the license permits it. Model-free browser translation uses `{ provider: 'native', from: 'en', to: 'it' }`.
- **Images:** `new RemoveBackground()` now uses MODNet, a portrait model, not a general object segmenter. To retain the old behavior pass `{ model: 'briaai/RMBG-1.4' }` to the class or composable after reviewing the commercial terms.
- **Vue:** install Vue 3.5 or later in the Vue 3 line if using `@volverjs/ai/vue`. It is an optional peer, not bundled with the core.

| Model | Intended use | Weight files | Backend | License |
| --- | --- | ---: | --- | --- |
| [Xenova/opus-mt-en-it](https://huggingface.co/Xenova/opus-mt-en-it) | English to Italian | 128.6 MB | WASM, q8 | [Apache 2.0 upstream](https://huggingface.co/Helsinki-NLP/opus-mt-en-it) |
| [Xenova/opus-mt-it-en](https://huggingface.co/Xenova/opus-mt-it-en) | Italian to English | 128.9 MB | WASM, q8 | [Apache 2.0 upstream](https://huggingface.co/Helsinki-NLP/opus-mt-it-en) |
| [Xenova/nllb-200-distilled-600M](https://huggingface.co/Xenova/nllb-200-distilled-600M) | Multilingual research | 894.6 MB | WASM, q8 | CC BY-NC 4.0 |
| [Xenova/whisper-tiny](https://huggingface.co/Xenova/whisper-tiny) | Multilingual transcription | 40.9 MB | WASM, q8 | Apache 2.0 |
| [Xenova/paraphrase-multilingual-MiniLM-L12-v2](https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2) | Multilingual search | 118.3 MB | WASM, q8 | [Apache 2.0 upstream](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2) |
| [Xenova/all-MiniLM-L6-v2](https://huggingface.co/Xenova/all-MiniLM-L6-v2) | English search | 23.0 MB | WASM, q8 | Apache 2.0 |
| [Xenova/clip-vit-base-patch32](https://huggingface.co/Xenova/clip-vit-base-patch32) | Experimental visual search | 89.1 MB vision, 64.5 MB text | WASM, q8 | MIT conversion, [upstream research limitations](https://huggingface.co/openai/clip-vit-base-patch32) |
| [Xenova/modnet](https://huggingface.co/Xenova/modnet) | Human portraits | 25.9 MB | WebGPU or WASM, fp32 | Apache 2.0 |
| [BritishWerewolf/U-2-Netp](https://huggingface.co/BritishWerewolf/U-2-Netp) | Single foreground subjects | 4.6 MB | WASM, fp32 | Apache 2.0 |
| [briaai/RMBG-1.4](https://huggingface.co/briaai/RMBG-1.4) | General subjects | 176.2 MB | WebGPU or WASM, fp32 | BRIA commercial agreement required for commercial use |

Sizes exclude tokenizers, configuration and runtime files. OPUS license links refer to the original models; the ONNX conversions do not declare separate license metadata. Check distribution rights before hosting weights. The exported `models` and `modelInfo(id)` expose the pinned revision and exact weight bytes. Custom translation models are outside this catalog.

```typescript
import { getInferenceCapabilities, models, RemoveBackground } from '@volverjs/ai'

const model = 'Xenova/modnet'
const { device } = await getInferenceCapabilities(model)
console.log(device, models[model].revision)
const remover = new RemoveBackground({
    model,
    device: 'auto',
    modelBaseUrl: '/models/',
    wasmBaseUrl: '/ort/'
})
```

`auto` checks for a usable WebGPU adapter on supported models, otherwise selects WebAssembly. A forced device never silently switches. The probe does not test driver stability, memory or model accuracy. A runtime error does not trigger a second download. The worker needs a secure context, module workers and WebAssembly; image processing also needs OffscreenCanvas.

### Self-hosted assets

Both classes and composables accept the two optional asset roots above. Set **both** to avoid external model and ONNX Runtime requests. Use trusted HTTP(S) directories without credentials, queries or fragments. The runtime directory serves executable JavaScript. Never take it from user input. Configure CORS when serving assets across origins. Relative image URLs resolve against the page base URL. Remote input image URLs still cause a fetch. For local inputs, pass a `File` or `Blob` to either API, or pass your own blob URL. Allow `blob:` in the worker's `connect-src` policy.

- Mirror the Hugging Face repository layout under `modelBaseUrl/<model-id>/resolve/<revision>/`. For example, `models/Xenova/modnet/resolve/fa2fa546052fba4c08921230a26cc69a333fca12/`. Keep `config.json` and the model-specific JSON files. For MODNet and U²-Netp include `preprocessor_config.json` and `onnx/model.onnx`. For MiniLM include `tokenizer.json`, `tokenizer_config.json`, `special_tokens_map.json` and `onnx/model_quantized.onnx`. For OPUS include `tokenizer.json`, `tokenizer_config.json`, `generation_config.json`, `onnx/encoder_model_quantized.onnx` and `onnx/decoder_model_merged_quantized.onnx`.
- Under `wasmBaseUrl`, serve `ort-wasm-simd-threaded.asyncify.mjs` and `ort-wasm-simd-threaded.asyncify.wasm` from the exact `onnxruntime-web` version in the lockfile. Include the same pair without `.asyncify` for older Safari. Serve `.wasm` as `application/wasm`, `.mjs` as JavaScript and support byte ranges on weights.
- Browser caches can be evicted. The library does not install a service worker or cache the application shell. See [release checks](test/RELEASE.md) for the actual offline scope and tested environments.

## Roadmap

See [GitHub Releases](https://github.com/volverjs/ai/releases) for published versions.

### 0.1.0: Reliable browser inference

- [x] Share initialization per worker, report progress to each caller, isolate request failures and allow retries. Reject outstanding calls on worker failure or termination.
- [x] Cancel individual jobs, ignore stale completions in Vue, pool translators by model and release workers and object URLs on scope disposal.
- [x] Keep `Translator`, `RemoveBackground` and the Vue entry point. Explain model terms and require a user action for demo downloads.
- [x] Refresh the runtime and align CI with pinned pnpm. Verify Node 22 and 24, a packed TypeScript and Vue consumer, and browser behavior on Chrome 158.
- [x] Document the model catalog, revision pins, licensing, model sizes, supported devices and self-hosted paths. Remove implicit restricted models and document the migration.
- [x] Add native and Transformers.js translation providers, pair-level capability checks, language normalization and opt-in fallback. Exercise the selection rules in tests and show the proposed engine before starting the playground translation.
- [x] Test missing adapters, cold downloads, cache reuse, interrupted loading and reloads without the model server. Verify live WASM, WebGPU and native translation on Chrome.

**Release checks:** [Results, limitations and reproduction steps](test/RELEASE.md). OPUS and MODNet passed on WebAssembly in Chrome 158, Firefox 162 and Safari 26.6.1 on macOS. Chrome also passed WebGPU and native translation. Mobile devices remain unverified.

### 0.2.0: Semantic search

- [x] Build `useEmbedding` and `useSemanticSearch` on a framework-independent in-memory index. Support stable item IDs, selected fields, top-k results and cancellable indexing.
- [x] Add hybrid search with configurable weights, whole identifiers and an in-memory term index. Compare all three rankings with one query embedding.
- [x] Build a playground for local JSON and CSV files and run reproducible benchmarks on 100, 1,000 and 10,000 records.
- [x] Add opt-in IndexedDB persistence with per-row fingerprints and explicit deletion.
- [x] Reuse unchanged vectors across updates and precompile portable binary indexes with the [offline build script](scripts/precompile-search.mjs).
- [x] Add `useSemanticCombobox` with keyword search before opt-in and selected labels outside the current result page.
- [x] Verify precompiled import, incremental updates, IndexedDB restore and sampled renderer memory in [desktop Chromium](test/SEMANTIC_SEARCH.md).
- [x] Measure search latency and sampled renderer memory on a [physical Galaxy S10](test/SEMANTIC_SEARCH.md#mobile-checks-2026-12-17) and check compatibility on simulated iOS 18.3.

### 0.3.0: Language and voice

- [x] Add native and bundled language detection with source confirmation before translation.
- [x] Add local Whisper transcription, microphone capture and TXT, SRT and WebVTT export. Exercise track cleanup in Chromium with synthetic audio.
- [x] Check [WAV and WebM transcription on a physical Galaxy S10](test/RELEASE.md) with synthetic speech, time inference and measure renderer memory.
- [x] Verify [microphone access and track cleanup](test/RELEASE.md) on the Galaxy S10 with the audio tracks disabled before recording.
- [x] Add an [i18n playground](docs/contents/translator.md#review-vue-i18n-files) for nested YAML and JSON. Compare locales, preserve placeholders and plural forms, and export approved changes. Check round trips with Vue I18n.

### 0.4.0: Vision

- [x] [Evaluate MODNet and U²-Netp](test/VISION.md) on difficult edges, partial alpha and the four sample photos. Offer separate downloads and compare cutouts in the playground.
- [x] Stream batch results in TypeScript and Vue, serialize image processing per worker and keep the preview canvas independent.
- [x] Check the comparison and batch flow in desktop Chromium with both real models and narrow viewports.
- [x] Add [local OCR](docs/contents/ocr.md) for printed Italian and English, manual rotation, word boxes and reviewed TXT exports. Check the packed worker with both language files.
- [x] Translate reviewed OCR text with optional source detection, explicit native or OPUS selection, side-by-side editing and separate TXT exports.
- [x] Check [OCR, detection, translation and both cutout models on a physical Galaxy S10](test/VISION.md#physical-galaxy-s10-2026-12-21), including cancellation and sampled renderer memory.
- [x] Add one-shot camera capture, four-corner page correction and optional contrast enhancement. Reuse one OPUS session across consecutive documents with [bounded idle time](test/VISION.md#camera-and-opus-follow-up-2026-12-21).
- [x] Verify [physical rear camera capture, OPUS reuse, idle release and renderer memory on the Galaxy S10](test/VISION.md#galaxy-s10-camera-and-opus-reuse-2026-12-21).
- [x] Run a [guided paper scan on the Galaxy S10](test/VISION.md#guided-paper-scan-on-galaxy-s10-2026-12-21) with manual corner placement, OCR review and OPUS translation.
- [x] Check [handle alignment, the 3× magnifier and long presses on the Galaxy S10](test/VISION.md#galaxy-s10-magnifier-check-2026-12-21). The repeat scan matched the full normalized A4 reference.
- [x] Add configurable [translation glossaries](docs/contents/translator.md#configure-a-glossary) and verify Italian and English weekday labels against the reference sheet.
- [x] [Check 12 synthetic documents and monitor desktop renderer memory](test/VISION.md#desktop-batches-and-memory-2026-12-21) across 144 results, cancellation, retry and worker release.
- [x] [Verify the glossary, scan replacement and 144 batch results on a physical Galaxy S10](test/VISION.md#galaxy-s10-release-checks-2026-12-22), including renderer memory after cancellation and termination.
- [ ] Complete the full-page photo validation tracked under [Document reader](#060-document-reader).
- [ ] Keep captioning experimental until accuracy, device memory and review workflows have been checked. Keep each download optional and independent of background removal.

### 0.5.0: Node.js runtime

- [x] Add an optional [Node.js CPU entry](#background-removal-in-nodejs) with verified local models, bounded queues and isolated native inference.
- [x] Process single images and batches with MODNet and U²-Netp. Test the packed entry on Node 22 and 24.
- [x] Share optional edge refinement across Node, browser and Vue, with a side-by-side quality check in the [vision tests](test/VISION.md).
- [x] Add [MiniLM embeddings and search](#embeddings-and-search-in-nodejs) with incremental updates and portable `.vvai` snapshots shared with the browser.
- [x] Add [offline OPUS translation and ELD language detection](#translation-and-language-detection-in-nodejs) with glossary support, direction checks and cancellation.
- [x] Add [Italian and English OCR and multilingual audio transcription](#ocr-and-transcription-in-nodejs) to the server API, with local assets and subtitle export.

### 0.6.0: Document reader

- [x] Read [digital and scanned PDFs](docs/contents/documents.md) one page at a time in TypeScript, Vue and Node.js. Keep the parser out of unrelated browser features.
- [x] Preserve the page number, text source and bounding boxes. Use the text layer first and make Italian or English OCR optional.
- [x] Support cancellation, page and raster limits, offline assets and a review playground.
- [x] Provide explicit CLI installation and offline verification of pinned assets. Never download a missing model during Node inference.
- [x] Run a [camera OCR stress test](test/RELEASE.md#camera-samples-2026-12-23) on rectified stills and video frames with different contrast and perspective. Report region-level errors separately from clean originals.
- [ ] Validate full-page accuracy on held-out, authorized photographs from multiple devices, including a representative set of Italian documents.
- [x] Check mixed PDFs, draft review, cancellation, zoom and navigation in desktop Chrome and on a [physical Galaxy S10](test/RELEASE.md#document-playground-checks). Measure renderer memory during 100 consecutive page reads on the phone.
- [x] Measure desktop Node memory over 100 pages and exercise [timeout, cancellation and retry](test/RELEASE.md#document-playground-checks).

### 0.6.1: Image diagnostics

- [x] Distinguish image size and aspect-ratio limits from malformed or unsupported images with [stable error codes](docs/contents/remove-background.md#handle-image-input-errors). Keep upload limits and avoid forwarding decoder diagnostics.
- [x] Make model selection explicit in examples: MODNet for portraits, U²-Netp for general subjects. Keep the existing default and [check optional refinement on hard contours](test/RELEASE.md#061-image-diagnostics).

### 0.6.2: Raw cutouts in Node.js

- [x] Add [opt-in RGBA and alpha-only output](docs/contents/remove-background.md#read-pixels-or-alpha-in-nodejs) while keeping encoded results unchanged by default. Check oriented dimensions, refined colors and original transparency with both CPU models.
- [x] Compare [memory and latency](test/RELEASE.md#raw-output-checks) with decoding a returned PNG, including the maximum supported pixel count.

### 0.6.3: Guided masks

- [x] Add an optional [guide mask](docs/contents/remove-background.md#guide-a-cutout) to single-image Node.js predictions. Check orientation, byte limits, source transparency and consistency across outputs. Keep detection and object selection outside the core API.
- [x] Compare [hard and gradual transitions](test/RELEASE.md#guide-mask-checks) at uncertain edges before and after resizing. Keep feathering opt-in because it can soften a correctly placed sharp edge.

### 0.7.0: Document search

- [x] [Measure repeat latency and memory](test/RELEASE.md#pdf-navigation-experiment) with and without reusing an open PDF on Node. Keep one session per scan and avoid retaining a full set of previews.
- [x] Split long pages into passages with stable document IDs, page numbers, offsets and references to the original regions.
- [x] [Compare keyword and hybrid retrieval](test/RELEASE.md#passage-checks) against annotated synthetic queries. Highlight the matching passage and show how to provide cited context to external applications.
- [x] Verify incremental replacements, removals and snapshot compatibility when segmentation or query normalization changes. Keep exact ranking until it misses a measured latency target.
- [x] [Check search, highlights, cancellation and memory](test/RELEASE.md#browser-passage-checks) on desktop Chrome and a physical Android phone with synthetic PDFs. Keep longer-lived sessions out of the default path.

### 0.8.0: Structured extraction

- [x] [Extract and review fields](docs/contents/documents.md#extract-structured-fields) with source locations, configurable rules and separate validation and approval states.
- [x] [Measure precision and recall per field](test/RELEASE.md#field-extraction-checks) on annotated synthetic pages, reporting text and OCR separately. A valid checksum does not prove that a value was read correctly.
- [x] [Check the field review controls, highlighting and JSON download](test/RELEASE.md#field-review-in-chrome) in desktop Chrome and on a physical Android phone.
- [x] [Compare native text and forced OCR](test/RELEASE.md#public-pdf-comparison) on a separate set of public PDFs. This checks agreement with another parser, not real-world accuracy.
- [ ] Validate accuracy against independently annotated documents before making real-world quality claims.

### 0.9.0: Multimodal experiments

- [x] Add experimental [visual search](docs/contents/visual-search.md) with separate image and text encoders, strict portable snapshots and a synthetic retrieval check.
- [x] [Benchmark visual search on product photographs](test/VISUAL_SEARCH.md) with external labels, alternate views, image transformations and a second set of product queries.
- [ ] Measure relevance on user-taken photos, download size and peak memory in desktop and mobile browsers before recommending a catalog size.
- [ ] Evaluate captioning and longer speech workflows against real use cases, memory budgets and model terms. These are experiments, not promised stable APIs.
- [ ] Benchmark optional instance segmentation on multiple subjects using independent masks, including failure cases and peak memory. Do not require another model for ordinary cutouts.

### 1.0.0: Stable local APIs

- [ ] Track cancellation, resource limits, typed failures, asset lifecycle, cache privacy and index migrations throughout development.
- [ ] Publish compatibility and benchmark results, review dependency security and licensing, document stable contracts and migrations, and validate Vue integrations. Experimental models are not a prerequisite for 1.0.

## Claude Code skill

The [volverjs-ai skill](skills/volverjs-ai/README.md) covers language detection, translation and glossaries, speech, camera capture, OCR, batch cutouts, local search, portable indexes and Vue integrations. Install it with `npx skills add volverjs/ai --skill volverjs-ai`. It does not install any models or libraries.

## Documentation
To learn more about `@volverjs/ai`, check [its documentation](https://volverjs.github.io/ai).

## License

The library is [MIT licensed](LICENSE). See [third-party credits and licenses](CREDITS.md) for bundled components. Downloaded models have their own terms.
