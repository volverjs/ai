import type { Prediction } from './protocol.js'
import { availableParallelism } from 'node:os'
import { setImmediate } from 'node:timers/promises'
import { AutoImageProcessor, AutoModel, env, LogLevel } from '@huggingface/transformers'
import sharp from 'sharp'
import { models } from '../models.js'
import { segment } from '../workers/imageMatte.js'
import { refineMatte, sourceAlpha } from '../workers/refineEdges.js'
import { isNodeImageModel, verifiedDirectory } from './assets.js'
import { featherGuide, pinGuide } from './guideMask.js'
import { decode, pixelBuffer } from './image.js'
import { GuideMaskError } from './protocol.js'

// These settings are process-wide. Only the dedicated child may load this module.
env.allowRemoteModels = false
env.useFSCache = false
env.logLevel = LogLevel.NONE

// Both raw and encoded cutouts must discard hidden background colors.
const clearTransparentRgb = (data: Uint8ClampedArray) => {
    for (let i = 3; i < data.length; i += 4) {
        if (data[i] === 0) {
            data[i - 3] = 0
            data[i - 2] = 0
            data[i - 1] = 0
        }
    }
}

export const load = async (modelPath: string, id: string) => {
    if (!isNodeImageModel(id)) {
        throw new RangeError('Unsupported image model')
    }
    const info = models[id]
    const directory = await verifiedDirectory(modelPath, id, info)
    const options = { local_files_only: true, device: 'cpu', dtype: info.dtype } as const
    const processor = await AutoImageProcessor.from_pretrained(directory, options)
    const model = await AutoModel.from_pretrained(directory, {
        ...options,
        session_options: { intraOpNumThreads: Math.min(4, availableParallelism()) },
    })
    return async ({ input, type, quality = 0.8, refineEdges, channels, guideMask }: Prediction, signal: AbortSignal) => {
        const pixels = await decode(input)
        signal.throwIfAborted()
        const { data, width, height } = pixels
        if (guideMask && (guideMask.width !== width || guideMask.height !== height || guideMask.data.length !== width * height)) {
            throw new GuideMaskError('Match the guide to the image dimensions after EXIF orientation')
        }
        const alpha = refineEdges || guideMask ? sourceAlpha(data) : undefined
        await segment(model, processor, pixels, signal)
        if (refineEdges && alpha) {
            // The guide needs original coverage after refinement has reused its seeds.
            await refineMatte(pixels, guideMask ? alpha.slice() : alpha, signal, setImmediate, guideMask?.data)
        }
        if (guideMask && alpha) {
            const fields = await pinGuide(data, alpha, guideMask, signal)
            if (fields) {
                await featherGuide(data, alpha, fields, signal)
            }
        }
        if (channels === 1) {
            return { width, height, channels, data: pixelBuffer(sourceAlpha(data)) }
        }
        clearTransparentRgb(data)
        if (channels === 4) {
            return { width, height, channels, data: pixelBuffer(data) }
        }
        const output = sharp(data, { raw: { width, height, channels: 4 } })
        return type === 'image/webp' ? output.webp({ quality: Math.max(1, Math.round(quality * 100)) }).toBuffer() : output.png().toBuffer()
    }
}
