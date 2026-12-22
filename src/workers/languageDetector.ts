import { detectLocally } from '../providers/localDetection'
import { WorkerStatus } from '../types'
import { reportError } from './common'

type Input = { action: 'detect', key: string, text: string } | { action: 'cancel', key: string }

addEventListener('message', ({ data }: MessageEvent<Input>) => {
    // Scoring a bounded sample is synchronous. The proxy drops cancelled replies.
    if (data.action !== 'detect') {
        return
    }
    const { key, text } = data
    try {
        postMessage({ status: WorkerStatus.Result, key, output: detectLocally(text) })
    }
    catch (error) {
        reportError(error, 'Language detection failed', key)
    }
})

postMessage({ status: WorkerStatus.Ready })
