import type { Prediction } from './protocol.js'
import { availableParallelism } from 'node:os'
import { setImmediate } from 'node:timers/promises'
import { AutoImageProcessor, AutoModel, env, LogLevel } from '@huggingface/transformers'
import sharp from 'sharp'
import { models } from '../models.js'
import { segment } from '../workers/imageMatte.js'
import { refineMatte, sourceAlpha } from '../workers/refineEdges.js'
import { isNodeImageModel, verifiedDirectory } from './assets.js'
import { decode } from './image.js'

// These settings are process-wide. Only the dedicated child may load this module.
env.allowRemoteModels = false
env.useFSCache = false
env.logLevel = LogLevel.NONE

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
    return async ({ input, type, quality = 0.8, refineEdges }: Prediction, signal: AbortSignal) => {
        const pixels = await decode(input)
        signal.throwIfAborted()
        const alpha = refineEdges ? sourceAlpha(pixels.data) : undefined
        await segment(model, processor, pixels, signal)
        if (alpha) {
            await refineMatte(pixels, alpha, signal, setImmediate)
        }
        const { data, width, height } = pixels
        // A transparent PNG can otherwise retain the removed background in its RGB channels.
        for (let i = 3; i < data.length; i += 4) {
            if (data[i] === 0) {
                data[i - 3] = 0
                data[i - 2] = 0
                data[i - 1] = 0
            }
        }
        const output = sharp(data, { raw: { width, height, channels: 4 } })
        return type === 'image/webp' ? output.webp({ quality: Math.max(1, Math.round(quality * 100)) }).toBuffer() : output.png().toBuffer()
    }
}
