---
index: 1
section: Get Started
title: Translator
description: 'Translator allows to convert text from one language to another with the AI model of your choice.'
---

### Select a translation provider

The default is `transformers` for compatibility. Use `native` to require the [browser Translator API](https://developer.mozilla.org/en-US/docs/Web/API/Translator) or `auto` to prefer it. Native and automatic sessions are bound to a single language pair. Create a new session when switching pairs.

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

This probe does not create a translator, start a worker or load weights. Show `choice.provider`, `choice.download` and `choice.model` before requesting consent. `null` as the provider means that no suitable engine was found. To use the exact choice shown, run this inside a click handler:

```typescript
async function onTranslate(text: string) {
    if (!choice.provider) {
        return
    }
    const pair = { from: choice.from, to: choice.to }
    const translator = new Translator(choice.provider === 'native'
        ? { ...pair, provider: 'native' }
        : { ...pair, provider: 'transformers', model: choice.model })
    try {
        return (await translator.translate(text)).output
    }
    finally {
        translator.terminate()
    }
}
```

For an automatic session use `new Translator({ ...options, allowFallback: true })` only after approving that specific fallback model. The same constructor options work with `useTranslator`. Automatic selection rechecks availability. The availability probe returns `unknown` if the browser does not answer within five seconds. This timeout does not apply to a download or a translation. `downloadable` and `downloading` still use native translation. A missing API or `unavailable` can select Transformers.js. A known policy block, indeterminate availability, a rejected probe, cancellation, denied permission or an error during creation or translation never triggers a fallback. Browsers can hide policy restrictions behind `unavailable`; opt out of automatic fallback if that distinction matters.

The native API requires a secure context and may need a user gesture for downloads. Use an explicit `native` session inside the gesture if the activation window is short. Native translation returns the final `output`; streaming `onUpdate` is specific to Transformers.js. Use `translator.provider` to inspect the engine and `terminate()` to release it.

### Configure a glossary

The local Translator example, [Image OCR](./#/examples/ocr) and [i18n playground](./#/examples/i18n) have an optional **Glossary** panel. Enter one `Source term = Target term` per line. Changes apply to the next translation or suggestion, never retroactively to a reviewed draft. The editors keep terms in memory only. Use **Reset glossary** to clear the list and restore calendar labels.

```typescript
import { createGlossary, Translator } from '@volverjs/ai'

const glossary = createGlossary({
    'Codice articolo': 'Item code',
    'Magazzino': 'Warehouse',
    'Martedì': 'Tue',
})
const translator = new Translator({
    provider: 'transformers',
    model: 'Xenova/opus-mt-it-en',
    from: 'it',
    to: 'en',
    glossary,
})
try {
    const { output } = await translator.translate('Martedì 10:45')
    // Tue 10:45
}
finally {
    translator.terminate()
}
```

A plain object works too. `createGlossary` validates the dictionary and returns an immutable snapshot that can be reused across calls. Provide entries in the direction you intend to translate. Terms are not automatically reversed or inferred from language detection. Supply a request-level `glossary` to replace the constructor dictionary for that request, or `{}` to ignore its terms. `calendarGlossary` is a separate switch.

- **Calendar labels:** Italian and English weekdays and months are built in for both directions. The rule applies to a whole label, optionally followed by a clock time for weekdays or a four-digit year for months. It does not replace words inside ordinary sentences. English `May`, `March` and `August` need the year to avoid ambiguous readings. Set `calendarGlossary: false` to disable these rules.
- **Custom terms:** the longest matching phrase takes precedence over shorter terms and built-in labels. Matching uses NFC normalization and lowercase comparisons. Replacement text is literal, keeps the supplied case and is never processed again. Use whole words and single spaces between words. Punctuation inside `Cod. articolo`, `P. IVA` or `Ricerca & sviluppo` is part of the phrase. A trailing delimiter such as a colon stays outside the match unless the term includes it. The glossary does not match arbitrary substrings or interpret regular expressions.
- **Limits:** up to 256 entries. Source terms have at most 120 UTF-16 code units and translations at most 300. Use non-empty, trimmed, single-line strings. Duplicate normalized keys are rejected. If calendar labels would split a request into more than 256 prose fragments, the engine handles those labels as ordinary text. Custom terms still apply. If those terms alone exceed the fragment limit, the request fails before inference. Identical prose fragments are translated once per request, never cached across requests.
- **Inference:** a fully covered request returns the usual result event without initializing the provider or downloading model weights. A worker script may already exist. `ready` still describes the engine, not the availability of dictionary entries. Provider validation and cancellation still apply. Text between matched terms is translated separately and in order. This can change grammar, so use precise phrases and review mixed results. The glossary is not a redaction tool.

`useTranslator` and `useOcrTranslator` accept the same constructor options. A manual Vue call can pass overrides as the second argument to `job.execute(text, { glossary })` or `ocrTranslator.translate(reading, { glossary })`. `translateOcr` also accepts them in its options. OCR checks matching phrases before splitting sentences, leaving numeric identifiers and times untouched. For example, `May 2027` is a dated heading in `Translator.translate`, but the OCR path sends only `May` to the translator. Use an explicit glossary entry for ambiguous headings on a calendar page. Vue I18n protects placeholders and plural branches before translating prose, then validates the assembled draft as usual.

### Detect the source language

Detection and translation are independent. `new LanguageDetector()` uses the browser API. `provider: 'local'` loads a dedicated worker with the extra-small [ELD](https://github.com/nitotm/efficient-language-detector-js) database (60 languages, Apache 2.0). The worker is bundled with the package, not fetched from a model hub. A browser may need to fetch the worker script from your application on first use.

```typescript
import { getLanguageDetectionCapabilities, LanguageDetector, resolveTranslationPair } from '@volverjs/ai'

const detection = await getLanguageDetectionCapabilities({ provider: 'auto' })
const detector = detection.provider && new LanguageDetector({ provider: detection.provider })

async function suggestSource(text: string) {
    if (!detector) {
        return
    }
    await detector.init()
    const { output } = await detector.detect(text)
    return resolveTranslationPair(output, { to: 'it' })
}
```

Show `detection.provider` and `detection.download` before calling `suggestSource` from a click. `browser` means a browser-managed download, `bundled` means the local JavaScript worker and `none` means the native detector is ready. `provider: null` means no detector was selected. A probe does not load either engine. `detect()` requires an explicit `init()` and accepts an `AbortSignal` in its second argument. Reuse the detector and call `detector.terminate()` when finished.

To recheck at initialization, use `new LanguageDetector({ provider: 'auto', allowFallback: true })`. Only a missing or unavailable API allows the bundled fallback. Downloadable native detectors still use the browser. A known policy block, timeout, failure or cancellation never triggers a fallback. The translation provider and its `allowFallback` option remain independent.

ELD examines the first 1,000 UTF-16 code units after leading whitespace and returns up to three candidates, or an empty array for unreliable text. Its `confidence` values are relative scores, not calibrated probabilities. `resolveTranslationPair` rejects a top score below 0.70, a lead below 0.05, an undetermined language or a conflicting pair. Pass `model` to check a fixed OPUS direction or get NLLB tokens. On a `RangeError`, ask for a manual source. Short or mixed texts may still be misidentified. For native translation, confirm the proposed pair before creating a translator in a separate user gesture.

For an already approved model, pass an initialized detector instead of a source code. The translator borrows it for that call and checks the detected pair before initializing translation. It still translates the full original text.

```typescript
const translator = new Translator({ model: 'Xenova/opus-mt-en-it' })
try {
    if (detector?.ready) {
        await translator.translate('Good morning, how are you?', { from: detector, to: 'it' })
    }
}
finally {
    translator.terminate()
}
```

In Vue, create both composables in `setup`. Call `translateOnClick` only after the user approves both the detector and the English-to-Italian model. `job.result`, `job.error` and `job.cancel()` cover the translation request, including detection. An explicit source string skips detection. Native and automatic translators remain bound to the pair they were created for.

```typescript
import { useLanguageDetector, useTranslator } from '@volverjs/ai/vue'

const languages = useLanguageDetector({ provider: 'local' })
const translation = useTranslator({ model: 'Xenova/opus-mt-en-it' })
const job = translation.translate(undefined, {
    from: languages.detector,
    to: 'it',
    immediate: false
})

async function translateOnClick(text: string) {
    await languages.init().promise
    return job.execute(text)
}
```

`languages.detector` exposes only `detect` for use as a translation source. Disposing the Vue scope cancels requests made through that handle. With `global: true`, matching provider and fallback settings share a session until the last scope releases it. If you need to review the language first, use `languages.detect(text)` and confirm the proposed pair before calling `translate`.

### Run on a Node server

Starting with 0.5.0, import server APIs from `@volverjs/ai/node`. Use Node 22.13+ in the 22 line or Node 24+. Use the browser entry for client applications. Sending client text to your own server is still a data transfer. Do not silently switch runtimes, log requests or expose model paths in responses.

**Detection alone** needs no native peer, browser API or model directory. The first `detect()` or `init()` loads the bundled ELD database in the Node process. Detection scores at most 1,000 UTF-16 code units after leading whitespace. It returns up to three candidates across 60 languages, or `[]` for unreliable input. It cannot reliably identify every short label or multilingual document.

```typescript
import { LanguageDetector, resolveSourceLanguage } from '@volverjs/ai/node'

const detector = new LanguageDetector()
try {
    const { output } = await detector.detect('Good morning, how are you?')
    const source = resolveSourceLanguage(output)
}
finally {
    await detector.terminate()
}
```

`resolveSourceLanguage` throws a `RangeError` for a score below 0.70, a lead below 0.05 or an indeterminate source. Ask for a manual language instead of guessing. Scores are not probabilities. You can also pass the candidates to `resolveTranslationPair(output, { to, model })` to validate a proposed direction.

**Translation** runs OPUS q8 on CPU in an isolated child process. Install the optional peer in the server application. The `skip` setting avoids extra GPU downloads on platforms with bundled CPU binaries. Keep the library and native packages external when bundling your server.

```bash
ONNXRUNTIME_NODE_INSTALL=skip pnpm add @huggingface/transformers@4.3.2
```

Choose one direction per instance. Node translation supports these two models, not the browser-native API, automatic provider fallback, NLLB or arbitrary checkpoints:

| Direction | Model | Revision |
| --- | --- | --- |
| Italian to English | `Xenova/opus-mt-it-en` | [fd0b89b9c052adc1f2f64152f555aa17353728be](https://huggingface.co/Xenova/opus-mt-it-en/tree/fd0b89b9c052adc1f2f64152f555aa17353728be) |
| English to Italian | `Xenova/opus-mt-en-it` | [075406e3c8c2c30634d4a1bd8f00c21d9e162011](https://huggingface.co/Xenova/opus-mt-en-it/tree/075406e3c8c2c30634d4a1bd8f00c21d9e162011) |

Under `modelPath/<model>/resolve/<revision>/` copy `config.json`, `generation_config.json`, `tokenizer.json`, `tokenizer_config.json`, `onnx/encoder_model_quantized.onnx` and `onnx/decoder_model_merged_quantized.onnx` byte for byte. The runtime verifies all six SHA-256 digests and the combined weight size before loading. Missing or modified assets fail locally. Use a trusted, read-only mirror without symlinks. `modelPath` defaults to `./models`, resolved at construction. Never accept a model identifier, options object or file path from a request body.

```typescript
import { createGlossary, LanguageDetector, Translator } from '@volverjs/ai/node'

const detector = new LanguageDetector()
const translator = new Translator({
    model: 'Xenova/opus-mt-en-it',
    modelPath: './models',
    glossary: createGlossary({ 'Item code': 'Codice articolo' }),
    maxPending: 4,
    timeoutMs: 120000
})

async function translateToItalian(text: string, signal: AbortSignal) {
    const { output } = await translator.translate(text, { from: detector, to: 'it', signal })
    return output
}

async function shutdown() {
    await Promise.all([translator.terminate(), detector.terminate()])
}
```

- **Direction:** omit `from` and `to` when the selected model's pair is already known. Explicit codes must match the model. An optional `from: detector` checks the source before inference, without changing models. The caller owns the detector.
- **Glossaries:** the same application and calendar rules apply as in the browser. A request glossary replaces the instance dictionary; `{}` clears custom terms for that call. Set `calendarGlossary: false` to disable calendar terms. A fully covered request needs no model or native peer. `ready` describes the engine, not the glossary.
- **Text:** limit requests to 4,096 UTF-8 bytes. After matching terms, Node uses `Intl.Segmenter` to split prose into sentences and preserves whitespace around them, including line breaks. Only distinct prose passages go to the model, at most 16 per call. Check abbreviations, context and terminology. This is not a document formatter or a redaction tool.
- **Tokens:** each input passage must fit 512 tokens, including special tokens. The decoder also rejects output that reaches its limit, since OPUS can force an end token there. On `ERR_AI_TOKEN_LIMIT`, split into shorter passages. There is no partial result or streaming callback. Review generated text even when it fits.
- **Load:** `init()` optionally warms the model. Reuse an instance per direction. `maxPending` (1 to 16, default 4) limits simultaneous requests including source detection. A full queue rejects with `ERR_AI_BUSY` before detection or glossary matching. All passages share one inference job and deadline. `timeoutMs` applies separately to startup and active inference, not time waiting in the queue. An active abort stops delivery immediately but holds its slot until the child replies. If an active job stops the process, unsent jobs receive `ERR_AI_NOT_STARTED`; retry explicitly.

### Translate text from an image

The [Image OCR playground](./#/examples/ocr) lets you correct text before translating it. The OCR language is a dictionary choice, not a detection result. To check a source before selecting a target, pass predictions to `resolveSourceLanguage`. It returns a language tag or throws on uncertain or indeterminate readings. Confirm the direction before invoking `translateOcr` or `useOcrTranslator`. See the [OCR guide](./#/ocr) for examples and document limits.

### Review Vue I18n files

Open [Examples > i18n playground](./#/examples/i18n) to compare a source locale with a target locale. The example uses English YAML and Italian JSON. Choose **Clear both** to start from scratch. Paste or open one UTF-8 mapping per language (not a wrapper containing several locales). Select the formats independently, enter BCP 47 tags such as `en-GB` and `it`, then choose **Compare files**. Leave the target empty to create a new locale. Changing either input discards previous drafts and approvals.

- Filter the original comparison by missing, identical, translated, mismatched and target-only messages. These labels describe the files, not translation quality. A draft or approval is tracked separately.
- Edit a translation or request a suggestion. The first suggestion can download the selected engine's assets: about 129 MB plus WebAssembly for an English/Italian OPUS direction, or a browser-managed language pack when supported. No model is needed for comparison, manual edits or export. Only message text is translated, not file names or keys.
- **Suggest all missing** fills eligible empty values throughout the catalog, not just the current page. Messages with no translatable prose are skipped. Invalid suggestions are flagged on their rows and the batch continues. Stopping the batch or encountering an engine error keeps completed drafts. Existing translations and drafts are not overwritten. Use **Revert** to restore the original target value.
- Choose **Approve** on each changed message. Editing it revokes approval. Preview or download **Approved changes only** for a nested patch, or **Updated target locale** to keep existing values, including target-only keys. Neither mode includes unapproved edits. Use the updated target for sparse array edits; the exporter refuses to invent earlier items.

The playground checks Vue I18n placeholders, literal interpolations, escapes, linked messages and plural branches again on export. Each branch must retain its own tokens, including repetitions. The editor does not convert between different plural rules. HTML, printf formats and messages over 500 characters require manual translation. Numbered printf arguments may be reordered. Unnumbered fields must stay in order.

The engine skips recognized email addresses such as `help{'@'}example.org`, URLs, inline code in backticks and identifiers such as `AX-204`, `USB_H42`, `account.settings`, `apiKey` and `--force`. Put spaces around addresses: an apostrophe in `o'connor{'@'}example.org` can be part of the mailbox. Use backticks to protect ambiguous identifiers, especially those beginning with a number. Check word order around placeholders, addresses and links before approving. Syntax checks cannot verify meaning or resolve linked keys.

Each input file is limited to 256 KiB, 3,000 nodes and 24 levels. A merged or reformatted export can exceed the input limits. Split large catalogs before reopening them here. Encoded key paths can contain up to 1,024 characters. Messages longer than 4,096 characters cannot be reviewed. Use string keys and quote numeric-looking strings in YAML. Non-string metadata in the target is retained when merging. If the target contains negative zero, use YAML for the merged file: JSON serialization would change it to zero. Duplicate keys, conflicting structures, YAML anchors, aliases, custom tags and unsafe keys cannot be used to overwrite data. YAML formatting may be normalized. JSON cannot retain comments. Keep a backup and run the exported messages in your application before replacing a locale.

### Choose a model

Since 0.1.0, Transformers.js requires an explicit model. The former default [Xenova/nllb-200-distilled-600M](https://huggingface.co/Xenova/nllb-200-distilled-600M) is licensed under CC BY-NC 4.0 for non-commercial use. Its quantized encoder and decoder total about 895 MB. Let users decide when to start the download. The catalog uses WebAssembly for quantized translation.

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

For NLLB, use one of the 202 [language tokens in the pinned tokenizer](https://huggingface.co/Xenova/nllb-200-distilled-600M/blob/261c31d1a5732c67cdd16d80e8d6088507c7ccea/special_tokens_map.json) or a matching BCP 47 tag. For example, `ko` maps to `kor_Hang`. For Norwegian, `no` defaults to Bokmål (`nob_Latn`), while `nn` selects Nynorsk (`nno_Latn`). The general Pashto tag `ps` defaults to Southern Pashto (`pbt_Arab`). These are NLLB defaults, not dialect detection. Use the exact token for language variants that share a browser alias.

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

```markup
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
<div class="vv-alert vv-alert--callout vv-alert--info mb-md">
  <div class="vv-alert__header">
    <div class="vv-alert__title">Info</div>
  </div>
  <div class="vv-alert__content">The <code>result</code> reactive property contains the <strong>partial translation</strong> during process
   and the <strong>final result</strong> when the translation is completed.</div>
</div>

You can use a custom model by passing the `model` option to the `useTranslator` function.

```typescript
const { translate } = useTranslator({
    model: 'Xenova/opus-mt-it-en'
})
```

`global: true` shares instances across scopes with matching provider, model, language pair and fallback consent. The reactive `provider` ref reports the active engine once ready. The last scope releases the instance automatically.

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

```markup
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
