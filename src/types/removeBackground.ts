import type { ImageOptions } from '../models'
import type { WorkerResultEvent } from './worker'

export { MAX_IMAGE_BYTES, MAX_IMAGE_PIXELS, MAX_IMAGE_SIDE } from '../imageErrors.js'

export type RemoveBackgroundSource = string | Blob
export type RemoveBackgroundEncoding = {
    type?: 'image/jpeg' | 'image/png' | 'image/webp'
    quality?: number
    /** Refine hard contours at source resolution. Off by default for soft or translucent subjects. */
    refineEdges?: boolean
}

export enum RemoveBackgroundAction {
    Init = 'init',
    Predict = 'predict',
}

export type RemoveBackgroundInitEvent = {
    action: RemoveBackgroundAction.Init
    options: ImageOptions
}

export type RemoveBackgroundPredictEvent = {
    action: RemoveBackgroundAction.Predict
    url: string
    render?: boolean
    config?: RemoveBackgroundEncoding
    key: string
}

export type RemoveBackgroundInputEvent
    = | RemoveBackgroundInitEvent
        | RemoveBackgroundPredictEvent
        | { action: 'cancel', key: string }

export type RemoveBackgroundResult = Blob
export type RemoveBackgroundWorkerResult = WorkerResultEvent<RemoveBackgroundResult> & { pixels?: ImageData }
