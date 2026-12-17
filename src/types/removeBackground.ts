import type { ImageOptions } from '../models'
import type { WorkerResultEvent } from './worker'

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
    config?: {
        type?: 'image/jpeg' | 'image/png' | 'image/webp'
        quality?: number
    }
    key: string
}

export type RemoveBackgroundInputEvent
    = | RemoveBackgroundInitEvent
        | RemoveBackgroundPredictEvent
        | { action: 'cancel', key: string }

export type RemoveBackgroundResult = Blob
export type RemoveBackgroundWorkerResult = WorkerResultEvent<RemoveBackgroundResult> & { pixels?: ImageData }
