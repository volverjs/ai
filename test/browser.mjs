import { getInferenceCapabilities, getTranslationCapabilities, models, RemoveBackground, Translator } from '@volverjs/ai'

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
            processor.predict(urls[1]),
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
        report({ sizes, canvas: target.width })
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

const run = async (name) => {
    try {
        if (name === 'recovery') {
            await recover()
        }
        else if (name === 'native') {
            await translate('native')
        }
        else if (name === 'concurrent') {
            await concurrent()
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
}
for (const button of document.querySelectorAll('button')) {
    button.onclick = () => run(button.id)
}
report({ browser: navigator.userAgent, opus: models[model].revision, modnet: models['Xenova/modnet'].revision })
report(await getTranslationCapabilities({ ...pair, provider: 'native' }))
report(await getInferenceCapabilities('Xenova/modnet'))
