# Translation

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
- `onUpdate` provides intermediate output for Transformers.js, not native translation. Do not require a worker on a native instance.
- For Vue use `useTranslator(options).translate(textRef, { immediate: false })`. Read `result`, `error` and `isLoading`; call `execute` or `cancel`. Later ref changes are watched even with `immediate: false`. Gate the input or create a consented session before wiring live edits.
