import type { load as loadImage } from './cutout.js'
import type { load as loadEncoder } from './encode.js'
import type { load as loadOcr } from './ocr.js'
import type { Command, Inference, Reply } from './protocol.js'
import type { load as loadSpeech } from './transcribe.js'
import type { load as loadTranslation } from './translate.js'
import process from 'node:process'
import { ImageInputError } from '../imageErrors.js'
import { isNodeEmbeddingModel, isNodeImageModel, isNodeTranslationModel } from './assets.js'
import { GuideMaskError, TranslationLimitError } from './protocol.js'

let predict: Awaited<ReturnType<typeof loadImage>>
let embed: Awaited<ReturnType<typeof loadEncoder>>
let translate: Awaited<ReturnType<typeof loadTranslation>>
let recognize: Awaited<ReturnType<typeof loadOcr>>
let transcribe: Awaited<ReturnType<typeof loadSpeech>>
let active: { key: string, controller: AbortController } | undefined
const send = (reply: Reply) => process.send?.(reply)

const missingDependency = (model: string) => {
    if (model.startsWith('ocr:')) {
        return 'Install sharp for Node OCR'
    }
    return `Install @huggingface/transformers${isNodeImageModel(model) ? ' and sharp for Node background removal' : ' for Node inference'}`
}

const init = async ({ model, modelPath }: Extract<Command, { action: 'init' }>) => {
    try {
        if (isNodeEmbeddingModel(model)) {
            embed = await (await import('./encode.js')).load(modelPath, model)
        }
        else if (isNodeTranslationModel(model)) {
            translate = await (await import('./translate.js')).load(modelPath, model)
        }
        else if (model === 'ocr:it' || model === 'ocr:en') {
            recognize = await (await import('./ocr.js')).load(modelPath, model === 'ocr:it' ? 'it' : 'en')
        }
        else if (model === 'Xenova/whisper-tiny') {
            transcribe = await (await import('./transcribe.js')).load(modelPath)
        }
        else {
            predict = await (await import('./cutout.js')).load(modelPath, model)
        }
        send({ status: 'ready' })
    }
    catch (error) {
        const missing = error instanceof Error && 'code' in error && error.code === 'ERR_MODULE_NOT_FOUND'
        const message = missing
            ? missingDependency(model)
            : 'Cannot load the local model. Check modelPath, pinned files and native dependencies.'
        send({ status: 'error', message })
    }
}

const errors = {
    predict: 'Cannot process the image.',
    embed: 'Cannot compute embeddings.',
    translate: 'Cannot translate the supplied text.',
    recognize: 'Cannot read the image.',
    transcribe: 'Cannot transcribe the audio. Check the format, samples and duration.',
}

const run = (command: Inference, signal: AbortSignal) => {
    switch (command.action) {
        case 'predict': return predict(command, signal)
        case 'embed': return embed(command.texts)
        case 'translate': return translate(command.texts, signal)
        case 'recognize': return recognize(command, signal)
        case 'transcribe': return transcribe(command, signal)
    }
}

process.once('disconnect', () => process.exit(0))
process.on('message', async (command: Command) => {
    if (command.action === 'init') {
        await init(command)
        return
    }
    const { key } = command
    if (command.action === 'cancel') {
        if (active?.key === key) {
            active.controller.abort()
        }
        return
    }
    const controller = new AbortController()
    active = { key, controller }
    try {
        const output = await run(command, controller.signal)
        controller.signal.throwIfAborted()
        send({ status: 'result', key, output })
    }
    catch (error) {
        if (command.action === 'recognize' && error instanceof WebAssembly.RuntimeError) {
            // A trapped WASM instance is not safe to reuse. An unkeyed error retires this child.
            send({ status: 'error', message: 'OCR engine stopped unexpectedly' })
        }
        else if (error instanceof ImageInputError || error instanceof GuideMaskError) {
            send({ status: 'error', key, code: error.code, message: error.message })
        }
        else if (error instanceof TranslationLimitError) {
            send({ status: 'error', key, code: 'ERR_AI_TOKEN_LIMIT', message: 'OPUS token limit reached. Split the text into shorter sentences.' })
        }
        else {
            send({ status: 'error', key, message: errors[command.action] })
        }
    }
    finally {
        active = undefined
    }
})
