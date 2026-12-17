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
