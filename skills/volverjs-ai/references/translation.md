# Language detection and translation

From 0.3, `getLanguageDetectionCapabilities` probes support without receiving user text. Choose `new LanguageDetector({ provider: 'local' })` for bundled ELD, or `provider: 'native'` for the browser. Initialize the detector explicitly before `detect(text)`. Pass the result's `output` to `resolveTranslationPair` with the target and model. Ask for the language on uncertain or unsupported results. The translator can borrow an initialized detector as `from`; the caller still owns it. In Vue, create `const languages = useLanguageDetector({ provider: 'local' })` during setup. After consent, await `languages.init().promise` before borrowing `languages.detector` and keep its scope alive. See the [detection guide](https://volverjs.github.io/ai/#/translator).

From 0.4, use `resolveSourceLanguage` to inspect a prediction before choosing the target. For terminology, pass `glossary: createGlossary({ 'Cod. articolo': 'Item code' })` for Italian to English. A request dictionary replaces the instance dictionary; `{}` clears custom terms for that call. `calendarGlossary: false` disables built-in calendar labels independently. Full matches require no weights, mixed prose can lose context, and a glossary is not a redaction tool. For Vue I18n, protect placeholders and plural branches and require approval before export. The i18n editor is a playground, not a package export.

Use `getTranslationCapabilities` to inspect the requested pair before rendering a download choice. Treat the response as a preview: availability can change. A proposed Transformers.js model is not permission to load it.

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

Show `choice.provider`, `choice.native` and `choice.download`. For native-only translation use `provider: 'native'` and no model. Call `init` or `translate` directly from a user action for native language pack downloads. Keep the instance for repeated work with the same pair.

```typescript
async function translateOnce(text: string, consentedToModel: boolean, signal: AbortSignal) {
    const translator = new Translator({ ...options, allowFallback: consentedToModel })
    try {
        const { output } = await translator.translate(text, { signal })
        return output
    }
    finally {
        translator.terminate()
    }
}
```

Call `translateOnce` from the action handler. For a long-lived session terminate on disposal, not on every keystroke. A different native or automatic language pair needs a new translator.

- Automatic selection prefers native, including downloadable packs. A missing or unavailable native API can use the specified model only with explicit `allowFallback: true`. A blocked, failed or unknown probe, cancellation or inference failure must not trigger a fallback download. Pin a provider when policy requires it.
- Omitting `provider` selects Transformers.js, not automatic detection. Supply a model matching the pair. OPUS is directional. Check the pinned tokenizer for NLLB language codes and its non-commercial terms.
- For NLLB, `no` defaults to Bokmål (`nob_Latn`), `nn` selects Nynorsk (`nno_Latn`) and `ps` defaults to Southern Pashto (`pbt_Arab`). Confirm ambiguous variants with the user rather than assuming a dialect.
- `onUpdate` provides intermediate output for Transformers.js, not native translation. Do not require a worker on a native instance. Aborting a request stops delivery immediately; an in-flight inference step may finish before cancellation takes effect.
- For Vue use `useTranslator(options).translate(textRef, { immediate: false })`. Read `result`, `error` and `isLoading`; call `execute` or `cancel`. Later ref changes are watched even with `immediate: false`. Gate the input or create a consented session before wiring live edits.
