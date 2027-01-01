import type { ClipTower, RuntimeOptions } from '../models'
import type { WorkerErrorEvent } from '../types'
import { ImageInputError } from '../imageErrors'
import { clipModel } from '../models'
import { WorkerStatus } from '../types'
import { ClipTokenLimit } from '../visual'
import { loadClip } from './clip'
import { createImageQueue, decodeImage } from './image'
import { loadOptions, reportError, reportProgress } from './runtime'

type Job = { action: 'visual', input: Blob | string, key: string, padding?: string }
export type ClipEvent = Job | { action: 'init', tower: ClipTower, options: RuntimeOptions } | { action: 'cancel', key: string }

let project: Awaited<ReturnType<typeof loadClip>>

const readPixels = async (input: Blob, signal: AbortSignal) => {
    const { canvas, context } = await decodeImage(input, signal)
    try {
        return context.getImageData(0, 0, canvas.width, canvas.height)
    }
    finally {
        canvas.width = 0
    }
}

const queue = createImageQueue<Job>(async ({ input, key, padding }, signal) => {
    try {
        const source = typeof input === 'string' ? input : await readPixels(input, signal)
        signal.throwIfAborted()
        const output = await project(source, padding)
        signal.throwIfAborted()
        postMessage({ status: WorkerStatus.Result, key, output }, { transfer: [output.buffer] })
    }
    catch (error) {
        if (error instanceof ClipTokenLimit) {
            postMessage({ status: WorkerStatus.Error, key, code: error.code, error: new RangeError(error.message) } satisfies WorkerErrorEvent)
        }
        else {
            throw error instanceof ImageInputError ? error : new Error('Cannot compute a visual embedding')
        }
    }
})

addEventListener('message', async ({ data }: MessageEvent<ClipEvent>) => {
    if (data.action === 'init') {
        try {
            const options = await loadOptions(clipModel, data.options)
            project = await loadClip(data.tower, clipModel, { ...options, progress_callback: reportProgress })
            postMessage({ status: WorkerStatus.Ready })
        }
        catch (error) {
            reportError(error, 'Cannot initialize CLIP')
        }
    }
    else if (data.action === 'cancel') {
        queue.cancel(data.key)
    }
    else {
        queue.add(data)
    }
})
