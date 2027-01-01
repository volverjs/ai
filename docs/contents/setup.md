---
index: 0
hero: true
section: Get Started
title: Setup
description: 'Detect languages, translate text, transcribe audio, search local records, generate embeddings and remove image backgrounds in the browser with TypeScript or Vue 3.'
---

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

Starting with 0.5.0, use the separate `@volverjs/ai/node` entry for [translation and language detection](./#/translator#run-on-a-node-server), [embeddings and search](./#/semantic-search#run-on-a-node-server), [background removal](./#/remove-background#run-on-a-node-server), [OCR](./#/ocr#run-on-a-node-server) and [transcription](./#/transcription#run-on-a-node-server). Detection uses the bundled ELD database. The Node guides list the optional dependencies and local files for model inference. The browser and Vue entries do not require them.

On Node, `LanguageDetector.detect()` runs ELD in your application process. Translation, embedding, background removal, OCR and transcription run in local child processes. Each child sets `ORT_DISABLE_TELEMETRY=1` before loading ONNX Runtime, without changing your application's environment. This disables ONNX Runtime's POSIX telemetry provider. Windows ETW tracing is controlled separately by the operating system. For deployments requiring network isolation, restrict outbound traffic at the process or container level.

Version 0.6.0 adds a separate [PDF reader and asset CLI](./#/documents). Use `@volverjs/ai/documents` in browsers or the Node entry on a server. Reading a digital PDF does not require OCR.

For browser applications, import the functionality you need:

```typescript
import { Translator } from '@volverjs/ai'

const translator = new Translator({ model: 'Xenova/opus-mt-en-it' })
```

The default provider runs inference inside a [Web Worker](https://developer.mozilla.org/en-US/docs/Web/API/Worker). For translation you can also choose the browser's built-in Translator API. Native sessions run through the window API and never start a Transformers.js worker.

<div class="vv-alert vv-alert--callout vv-alert--warning mb-lg">
  <div class="vv-alert__header">
    <div class="vv-alert__title">Warning</div>
  </div>
  <div class="vv-alert__content">Reuse a Transformers.js instance to avoid loading multiple copies of the same model. Native translation sessions are specific to a language pair.</div>
</div>

### Migrating from 0.0.x

Pass `model` to `Translator` and `useTranslator` when using Transformers.js. `Xenova/nllb-200-distilled-600M` is still available explicitly for non-commercial use. Native translation does not require a model ID. Background removal now defaults to `Xenova/modnet` for portraits. Select `briaai/RMBG-1.4` only if its license covers your use.

### Model catalog and hosting

`models` and `modelInfo(id)` expose revisions, licenses, weight sizes in bytes, tensor formats and supported devices. `getInferenceCapabilities(id)` checks whether a supported adapter is available before loading weights. Use the `modelBaseUrl` and `wasmBaseUrl` options to host model files and ONNX Runtime yourself. See the [catalog and mirror layout](https://github.com/volverjs/ai#migration-and-model-catalog) for exact paths.

[Image OCR](./#/ocr) runs Tesseract in its own worker, independent of Transformers.js. Set `assetBaseUrl` to serve the OCR runtime and language files from a trusted directory. The first call to `init()` or `recognize()` loads only the runtime and selected language.

### Model initialization

For Transformers.js, the first call to `init()`, `translate()`, `predict()`, `embed()` or `transcribe()` loads the model from the browser cache or [Hugging Face Hub](https://huggingface.co/docs/hub/index). Check the model license and ask before starting a large download. Concurrent calls on one instance share initialization.

[Language detection](./#/translator) requires an explicit `init()` before `detect()`. [Recording audio](./#/transcription) requires microphone permission but does not load Whisper. You can compare [Vue I18n files](./#/examples/i18n) without a model.

For the experimental [visual search](./#/visual-search), `embedImage()` and `embedText()` load separate CLIP weights on demand. A matching image index can be imported and queried by text without loading the vision weights.

For [semantic search](./#/semantic-search), a new collection needs document embeddings. You can instead import a matching precompiled index and start with keyword queries without loading the model. Enable semantic or hybrid queries when the user opts in.

```typescript
await translator.init()
```

Otherwise the model is initialized automatically when you call any method that requires the model to be loaded.

### Download progress

Each caller can supply its own progress handler, even during a shared download.

```typescript
await translator.init({
    onProgress: ({ file, progress }) => {
        console.log(`Download progress of ${file} is ${progress}%`)
    }
})
```

### Cancellation and cleanup

Pass an `AbortSignal` to `init`, `translate` or `predict`. Calling `abort()` rejects only that caller's promise with `AbortError` by default. A shared download continues. Inference stops cooperatively, so GPU work may still complete. A model load failure allows a fresh `init()` on the same instance.

Call `terminate()` to release a worker that you own. Termination and worker crashes reject pending calls and close the instance. Create a new instance to resume. In Vue, `cancel()` stops the current operation and a shared worker is released when its last scope ends.
