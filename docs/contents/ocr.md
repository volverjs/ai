---
index: 5
section: Get Started
title: Image OCR
description: 'Read printed Italian or English from local images, then review the text against the original.'
---

### Try a local image

Open the [Image OCR playground](./#/examples/ocr). Choose a PNG, JPEG or WebP, or generate a sample in the tab. Rotate a sideways image until the text is upright. Pick the language printed on the image and select **Read text**. Only this action loads the recognition engine. Background removal and captioning are independent.

Use **Show word boxes** to compare the recognition with the image. Correct the draft before selecting **Approve text** to enable copy and TXT download. Editing or rotating revokes approval. The boxes and confidence describe the original OCR result, not your edits. Reading again replaces the draft on success. Clear the image to discard it and the reviewed text. A replacement file must decode successfully and fit the image limits before it replaces the previous reading and its approvals.

### Capture and straighten a page

Choose **Open camera** to request a video preview without audio. The page asks for the rear camera when possible. Frame the page, then choose **Capture photo**. The stream stops before the JPEG is encoded. Nothing is recorded in the background. **Cancel camera**, leaving the page or hiding the tab also stops the preview. If permission is denied, use **Open image** instead.

For an existing image select **Adjust page**. For a camera photo the editor opens automatically. Rotate first, then move the four numbered corners clockwise from the top left. Hold a handle to see a 3× magnifier. Drag until the page corner lines up with the center of the crosshair, then release. The magnifier moves below the handle when there is not enough room above it. For keyboard control, focus a handle and use the arrow keys (Shift for a larger step). **Full page** resets the crop. Enable **Enhance text contrast in grayscale** for a dim or faded print. **Preview scan** straightens the selected quadrilateral. **Adjust again** returns to the original, not the previously resampled preview.

**Use image** replaces the source and discards existing drafts only after the new scan opens successfully. Cancelling or failing to open the scan leaves the previous image, drafts and approved TXT links intact. Neither taking a photo nor straightening it starts OCR or translation. Select **Read text** when ready. Word boxes refer to the prepared image, not the original photo.

```typescript
import { prepareDocument, startCamera } from '@volverjs/ai'

// Call from an explicit user action with an unused <video muted playsinline>.
const camera = await startCamera(video, { signal, facingMode: 'environment' })

// On a separate shutter action, capture one image. To discard instead, call camera.stop().
const photo = await camera.capture()
const scan = await prepareDocument(photo, {
    corners: [
        { x: 0.20, y: 0.10 },
        { x: 0.80, y: 0.10 },
        { x: 0.90, y: 0.90 },
        { x: 0.10, y: 0.90 },
    ],
    enhance: true,
    signal,
})
```

`startCamera` requires a visible, secure page and `getUserMedia`. `facingMode` is a preference (`environment` or `user`), not a guarantee. A session closes on capture, cancellation, track loss, page hide or two minutes after the request begins. Its `signal` aborts when closed. Pass an `AbortSignal` to cancel while waiting for permission. Browsers cannot dismiss that prompt programmatically; a stream granted later is stopped without displaying it. The library does not request microphone access or save the photo to disk.

`prepareDocument` accepts the same local image formats and input limits as OCR. Use `rotation` to turn the image clockwise before applying `corners` (normalized coordinates from 0 to 1 in the rotated preview). The order is top left, top right, bottom right, bottom left. Omit corners to use the whole image. Crossed, concave or degenerate selections are rejected. The output is a PNG composited on white, in color unless `enhance` is enabled. Both snapshots and scans are bounded to 4,000,000 pixels and 2,560 pixels per side. Perspective correction estimates dimensions from the longer opposing edges; it does not infer a paper size. A separate worker runs the scan, then exits. No additional weights are required.

In Vue, call `useCamera()` from `@volverjs/ai/vue` during setup. Bind a muted inline video and pass its element to `await camera.start(video)`. Enable the shutter when `camera.isReady.value` is true. `await camera.capture()` returns a blob or `undefined` if stopped or unsuccessful. Check `camera.error.value` for failures. `camera.stop()` also cancels a pending request. The scope releases the camera automatically.

### Translate reviewed text

**Approve text** also unlocks the optional translation panel. The OCR dictionary suggests an initial direction. It does not prove which language is on the page. Select Italian to English or English to Italian, or open **Check the source language** to try ELD or the browser detector. A suggestion never switches direction or starts a translation by itself. Short or mixed readings may need manual selection.

Open **Glossary** to supply terminology for the selected direction. For example, `Cod. articolo = Item code` turns `Cod. articolo AX-204` into `Item code AX-204`. Italian and English weekday labels such as `Martedì` are translated locally by default, so `Martedì 10:45` becomes `Tuesday 10:45` without passing the time to the model.

Correcting and reapproving the same reading keeps the selected direction, glossary and calendar setting. A new image or a reading with a different OCR dictionary supplies a fresh language hint. A change of direction clears custom terms and restores the default calendar setting. Entries are not saved to browser storage. See the [translator guide](./#/translator) for matching rules.

Pick **Translate in browser** when available, or explicitly choose **Translate with OPUS**. A browser language pack may be required. OPUS uses the selected direction's pinned model (about 129 MB of weights plus tokenizer and runtime). There is no automatic switch between providers and no NLLB download. Only the approved text is translated. No image is passed to the translator.

After a successful translation, the playground keeps one OPUS worker ready for the same direction for up to 60 seconds of inactivity. Use **Replace** or **Open camera** for another page. Each translation still needs an explicit action and the result cache is local to that call. **Release OPUS** frees the worker without removing the draft. Changing direction, switching to the native provider, cancelling an active run, a translation error, clearing the image, hiding the page or leaving it also releases the model. A warm session can retain substantial memory, so release it when done. This timeout belongs to the playground, not the standalone `Translator` or Vue worker pool.

Compare the drafts side by side. **Approve translation** enables a separate copy action and `translation.txt`. Editing the translation revokes only its own approval. Editing or rotating the source, changing direction, clearing the image or completing a new reading invalidates the translation. A cancelled or failed retry leaves the previous draft intact. A successful retry replaces it.

### TypeScript

```typescript
import { Ocr } from '@volverjs/ai'

async function readPhoto(photo: File, signal: AbortSignal) {
    const reader = new Ocr({ language: 'it' })
    try {
        const { output } = await reader.recognize(photo, {
            layout: 'block',
            rotation: 0,
            signal,
        })
        return output
    }
    finally {
        reader.terminate()
    }
}
```

Use `it` for Italian or `en` for English. The language is fixed per instance. The engine does not infer a language from your image. For several images in one language, reuse the reader and await each `recognize` call before submitting the next. Terminate it when finished.

- **Input:** a local `File` or `Blob` with MIME type `image/png`, `image/jpeg` or `image/webp`. No URL strings. Maximum 25 MiB, 16,777,216 pixels and 8,192 pixels per side. The browser may allocate the decoded bitmap before dimensions are known. For PDFs, use the [document reader](./#/documents) in 0.6.0 or later, or convert each page to an image first.
- **Layout:** `block` (default) treats the image as a uniform text block. Use `line` for a single printed line or `auto` for page segmentation. Prefer a focused full-resolution still over a video preview frame. Crop distracting graphics when possible. Correcting perspective cannot recover blurred characters. Handwriting, small type and complex tables may be unreliable.
- **Rotation:** `0`, `90`, `180` or `270` degrees clockwise after the browser decodes the image. There is no automatic orientation detection. Transparent pixels are composited on white.
- **Result:** `output.text` preserves internal line breaks. `output.language`, `rotation`, `width` and `height` describe the recognized image. Each member of `output.words` has `text`, `confidence`, `x`, `y`, `width` and `height`. Coordinates start at the upper left of the rotated image, in pixels. An empty reading has `text: ''`, `words: []` and `confidence: null`.
- **Confidence:** the engine's score from 0 to 100 is not a probability. Verify names, accented characters, prices and identifiers against the image. Render text as plain text, never as HTML.

### Translate a document in TypeScript

Call this function from a separate translation action. The dictionary language is used by default. Pass `from` to override it after checking the actual text. The helper does not enforce a review policy: the caller decides which text to submit. A `Translator` is borrowed, not terminated by `translateOcr`.

```typescript
import type { OcrResult } from '@volverjs/ai'
import { translateOcr, Translator } from '@volverjs/ai'

async function translateToEnglish(reading: OcrResult, approvedText: string, signal: AbortSignal) {
    const translator = new Translator({ model: 'Xenova/opus-mt-it-en' })
    try {
        return await translateOcr(
            { language: reading.language, text: approvedText },
            translator,
            { from: 'it', to: 'en', signal },
        )
    }
    finally {
        translator.terminate()
    }
}
```

The result is `{ from, to, text }`. Word boxes and confidence belong only to the source. For a native session use `new Translator({ provider: 'native', from: 'it', to: 'en' })` with the same pair. The OCR mirror does not cover OPUS: configure the translator's own `modelBaseUrl` and `wasmBaseUrl` for local hosting.

The helper keeps matching glossary phrases together before splitting sentences, including abbreviations and symbols such as `P. IVA` and `Ricerca & sviluppo`. Line breaks, tabs, column gaps and protected identifiers remain boundaries. Outside a matched phrase, common terminal punctuation followed by a space starts a new span because OPUS can otherwise omit a second sentence on the same line. An unlisted abbreviation may still split. It keeps tokens containing digits, `@` or `_`, common URL forms and several currency and product markers outside the model. This is a heuristic, not document layout reconstruction. Check amounts, dates and identifiers against the source. Text is submitted sequentially in spans up to 300 UTF-16 code units, with identical spans translated once per call. `onSegment(completed, total)` reports completed spans, including repeats. `onProgress` reports model loading. Cancelling rejects the operation without publishing partial output.

Submit at most 32,768 UTF-16 code units and 256 translatable spans per call. A reading without prose, or a single translatable word longer than 300 units, is rejected before inference. Split larger documents into smaller sections. Long or fragmented sentences may translate less naturally than full paragraphs.

### Loading and cancellation

Construction does not spawn a worker or start a download. `recognize()` initializes automatically. To preload after consent, call `reader.init({ signal, onProgress })`. The progress callback reports the start and completion of each asset, not recognition progress. One worker decodes and reads one image at a time.

An abort rejects the waiting call, skips queued work and prevents a late result from updating the caller. A shared initialization or synchronous WASM operation already in progress may finish. To stop a standalone worker immediately, call `terminate()` and create a new instance for the next image. The playground releases its standalone worker after each run.

### Vue 3

```typescript
import { useOcr } from '@volverjs/ai/vue'

const { recognize, result, isLoading, error, cancel, reset } = useOcr({
    language: 'en',
})

async function onRead(file: File) {
    await recognize(file, { layout: 'line' })
    return result.value?.text
}
```

Call `useOcr` during setup and `recognize` from a user action. The latest call owns the result. `cancel()` stops waiting and `reset()` also clears the result. Pass `global: true` to share an engine across scopes with the same language and asset directory. Each caller keeps separate reactive state. Disposing a scope cancels its requests. The last scope releases the worker.

For translation, set up a separate composable for the confirmed direction. It does not watch the OCR result or start inference on mount. Call `translate` only on approval, and call `reset` when the source changes.

```typescript
import { useOcrTranslator } from '@volverjs/ai/vue'

const translation = useOcrTranslator({
    model: 'Xenova/opus-mt-en-it',
    from: 'en',
    to: 'it',
})

async function onTranslate(approvedText: string) {
    await translation.translate({ language: 'en', text: approvedText })
    return translation.result.value?.text
}
```

The composable exposes `isLoading`, `progress`, `error`, `result`, `cancel()` and `reset()`. Starting a new translation supersedes the previous call. With `global: true`, matching `useOcrTranslator` scopes share one session but keep separate results. They never share the worker exposed by `useTranslator().translator`. This protects against accidental cross-component access, not untrusted scripts in the same page.

### Run on a Node server

Use `@volverjs/ai/node` from 0.5.0 or later. Install `sharp@0.35.6` in the ESM server application. The Tesseract.js-core 6.1.2 loader is bundled. No browser, `@huggingface/transformers`, system Tesseract or GPU is needed.

Put `tesseract-core-lstm.wasm` and either `ita.traineddata.gz` or `eng.traineddata.gz` in `modelPath/ocr/`. Choose the exact files in the asset table below. The default root is `./models`, resolved at construction. The child checks the size and SHA-256 digest of each required file before initializing WebAssembly or decompressing the dictionary. Use a private, read-only mirror without symlinks. Missing or modified assets fail locally, never triggering a download.

```typescript
import { Ocr } from '@volverjs/ai/node'

const reader = new Ocr({ language: 'it', modelPath: './models', maxPending: 2 })

async function readPage(bytes: Uint8Array, signal: AbortSignal) {
    const { output } = await reader.recognize(bytes, { layout: 'block', rotation: 0, signal })
    return output
}

async function shutdown() {
    await reader.terminate()
}
```

- Pass `Buffer` or `Uint8Array` containing one PNG, JPEG or WebP image. No paths, URLs, PDF, SVG or animation. Apply the 25 MiB limit before buffering. Images are limited to 16,777,216 pixels and 8,192 per side.
- In 0.6.1 and later, browser and Node image OCR report `ERR_AI_IMAGE_LIMIT` for a known size violation and `ERR_AI_IMAGE_INVALID` for unsupported or undecodable input. See [image input errors](https://volverjs.github.io/ai/#/remove-background#handle-image-input-errors). These codes do not apply to PDF pages.
- Choose `it` or `en` at construction. `layout` accepts `auto`, `block` (default) or `line`. Sharp applies EXIF orientation, then the requested clockwise rotation (0, 90, 180 or 270 degrees). Transparent pixels are composited onto white. `width`, `height` and word boxes refer to this final orientation. A blank page returns empty text, no words and `confidence: null`.
- Keep an instance per active language. `init()` is optional. Just like [Node background removal](./#/remove-background#run-on-a-node-server), requests share a bounded queue and one isolated child per instance. A caller can abort immediately, but synchronous recognition can keep its slot until completion or timeout. Set `timeoutMs` to suit your workload. Reject overload (`ERR_AI_BUSY`) instead of buffering more requests.
- Sending a document to your server transfers its contents. Do not log images or results. Review the text and language before explicitly passing it to a [Node translator](./#/translator#run-on-a-node-server). The browser camera and document editor are separate from server OCR.

### Self-host the assets

The worker bundles the JavaScript loader from [Tesseract.js-core](https://github.com/naptha/tesseract.js-core) 6.1.2 ([Apache 2.0](./licenses/tesseract.txt)). It fetches the WASM binary and one compressed language file from jsDelivr by default. First use needs about 4.5 MB for Italian or 5.8 MB for English, plus the worker. Files may come from the browser HTTP cache on later runs. No image, OCR output or user-supplied path is sent to the asset server.

To avoid external requests, serve the files below from a trusted directory and pass `assetBaseUrl: '/ocr/'` to `Ocr` or `useOcr`. Both the WASM binary and language file must come from that directory. There is no CDN fallback. The exported `ocrAssets` lists filenames, URLs, sizes and integrity values.

| Asset | Bytes | Required for |
| --- | ---: | --- |
| [tesseract-core-lstm.wasm](https://cdn.jsdelivr.net/npm/tesseract.js-core@6.1.2/tesseract-core-lstm.wasm) | 2,871,085 | Both languages |
| [ita.traineddata.gz](https://cdn.jsdelivr.net/npm/@tesseract.js-data/ita@1.0.0/4.0.0_best_int/ita.traineddata.gz) | 1,660,998 | Italian |
| [eng.traineddata.gz](https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int/eng.traineddata.gz) | 2,952,873 | English |

Serve the exact bytes without redirects. Do not mark the `.gz` files with `Content-Encoding: gzip`: the worker inflates them after the browser checks integrity. Use `application/wasm` for the runtime and `application/octet-stream` for the language files. Allow CORS for cross-origin assets. Use HTTPS or loopback, module workers, WebAssembly, `DecompressionStream`, `createImageBitmap` and `OffscreenCanvas`. Restrictive policies must allow the worker, the asset directory in `connect-src` and WebAssembly execution. Never use an asset directory chosen by an untrusted caller.
