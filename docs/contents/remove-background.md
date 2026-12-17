---
index: 1
section: Get Started
title: Remove Background
description: 'Remove the background from an image using a state-of-the-art background removal AI model, designed to effectively separate foreground from background in a range of categories and image types.'
---

### Create an instance

Since 0.1.0, the default is [Xenova/modnet](https://huggingface.co/Xenova/modnet) for **portraits** (Apache 2.0, about 26 MB). The worker probes for a WebGPU adapter and otherwise uses WebAssembly. Set `device: 'wasm'` or `device: 'webgpu'` to require one backend. For general subjects, explicitly select `new RemoveBackground({ model: 'briaai/RMBG-1.4' })`. Commercial use of [RMBG-1.4](https://huggingface.co/briaai/RMBG-1.4) requires an agreement with BRIA. The MIT license covers the library code, not the model weights.

```typescript
import { RemoveBackground } from '@volverjs/ai'

const removeBackground = new RemoveBackground()
```

### Process an image

To remove the background from an image, use the `predict` method passing the image URL.

```typescript
const sourceImageURL = 'https://example.com/image.jpg'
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

### Canvas

Bind a canvas on the first `init` or `predict` call of a fresh instance. Use a separate instance and a new canvas for a different drawing target. The worker processes the image, but the caller checks cancellation and request order before painting. Each successful request returns its own blob, even when only the latest request may paint.

```typescript
const canvas = document.getElementById('canvas') as HTMLCanvasElement
const canvasRemover = new RemoveBackground()
await canvasRemover.predict(sourceImageURL, { canvas })
```

<div class="vv-alert vv-alert--callout vv-alert--info mb-lg">
  <div class="vv-alert__header">
    <div class="vv-alert__title">Info</div>
  </div>
  <div class="vv-alert__content">
    <code>@volverjs/ai</code> uses <a href="https://web.dev/articles/offscreen-canvas" target="_blank">OffscreenCanvas</a> to process the image in a worker. The instance retains the drawing surface so it can discard cancelled results before painting.
  </div>
</div>

### Vue.js

If you are using Vue.js, you can use the Composition API to create a reactive background removal.

```markup
<script lang="ts" setup>
import { useRemoveBackground } from '@volverjs/ai/vue'
import { ref } from 'vue'

const sourceImageURL = ref('https://example.com/image.jpg')
const { predict } = useRemoveBackground()
const { resultUrl } = predict(sourceImageURL)
</script>

<template>
    <img :src="sourceImageURL" alt="Source Image">
    <img v-if="resultUrl" :src="resultUrl" alt="Result Image">
</template>
```
The `resultUrl` reactive property contains the URL of the processed image. Change the `sourceImageURL` to trigger the background removal process.

To use a canvas element, pass the canvas element to the `predict` method.

```markup
<script lang="ts" setup>
import { useRemoveBackground } from '@volverjs/ai/vue'
import { ref } from 'vue'

const sourceImageURL = ref('https://example.com/image.jpg')
const canvasEl = ref<HTMLCanvasElement>()
const { predict } = useRemoveBackground()
predict(sourceImageURL, {
    canvas: canvasEl
})
</script>

<template>
    <img :src="sourceImageURL" alt="Source Image">
    <canvas ref="canvasEl"></canvas>
</template>
```

By default, a new worker is created for each `useRemoveBackground` call. You can share the worker across multiple components by passing `global` option.

```typescript
const { predict } = useRemoveBackground({
    global: true
})
```

The model is initialized automatically when you use the `predict` function.
To monitor the download progress, you can use the `progress` reactive property.

```typescript
const { resultUrl, progress } = predict(sourceImageURL)
watch(progress, files => console.log({ ...files }), { deep: true })
```

To initialize the model manually, you can use the `init` method.

```typescript
const { init } = useRemoveBackground()
const canvasEl = ref<HTMLCanvasElement>()
onMounted(() => {
    init({
        canvas: canvasEl
    })
})
```

Below is a complete example of a Vue.js component that uses the `useRemoveBackground` function.

```markup
<script lang="ts" setup>
import { useRemoveBackground } from '@volverjs/ai/vue'
import { ref, watch } from 'vue'

const sourceImageURL = ref('https://example.com/image.jpg')
const canvasEl = ref<HTMLCanvasElement>()
const { predict } = useRemoveBackground()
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
    // Ref<string> | string | undefined
    // the source image URL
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
    <canvas ref="canvasEl"></canvas>
</template>
```
