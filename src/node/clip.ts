import type { ClipTower } from '../models.js'
import type { VisualRequest } from './protocol.js'
import { availableParallelism } from 'node:os'
import { env, LogLevel } from '@huggingface/transformers'
import { clipInfo, clipModel, models } from '../models.js'
import { loadClip } from '../workers/clip.js'
import { verifiedDirectory } from './assets.js'

export const load = async (modelPath: string, tower: ClipTower) => {
    const decode = tower === 'clip-vision' ? (await import('./image.js')).decode : undefined
    const directory = await verifiedDirectory(modelPath, tower, clipInfo(tower))
    env.allowRemoteModels = false
    env.useFSCache = false
    env.logLevel = LogLevel.NONE
    const project = await loadClip(tower, directory, {
        local_files_only: true,
        device: 'cpu',
        dtype: models[clipModel].dtype,
        session_options: { intraOpNumThreads: Math.min(4, availableParallelism()) },
    })
    return async ({ input, padding }: VisualRequest, signal: AbortSignal) => {
        if (typeof input === 'string') {
            signal.throwIfAborted()
            return project(input)
        }
        if (!decode) {
            throw new TypeError('Expected text')
        }
        const source = await decode(input)
        signal.throwIfAborted()
        return project(source, padding)
    }
}
