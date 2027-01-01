import { clipModel, models } from './models.js'
import { isUnitVector } from './searchVectors.js'

const clip = models[clipModel]
export const dimensions = clip.dimensions
export const imageMatte = 128
export const imageIdentity = JSON.stringify([clipModel, clip.revision, clip.dtype, dimensions, `gray${imageMatte}-center-224-v2`, 'l2'])

export type ImageFit = 'cover' | 'contain'
export type ImageFraming = { fit?: 'cover', background?: never } | { fit: 'contain', background?: string }
const containPrefix = `${imageIdentity}:contain-v1:`

// Undefined means the original center crop. Padding never replaces the alpha matte.
export const imagePadding = ({ fit = 'cover', background }: ImageFraming) => {
    if (fit === 'cover' && background === undefined) {
        return undefined
    }
    if (fit !== 'contain') {
        throw new TypeError('Choose cover or contain. Only contain accepts a background.')
    }
    if (background === undefined) {
        return '#ffffff'
    }
    if (typeof background !== 'string' || !/^#[\da-f]{6}$/iu.test(background)) {
        throw new TypeError('Use a six-digit #RRGGBB padding color')
    }
    return background.toLowerCase()
}

export const imageSpace = (padding?: string) => padding === undefined ? imageIdentity : containPrefix + padding
export const isImageSpace = (identity: string) => identity === imageIdentity
    || (typeof identity === 'string' && identity.startsWith(containPrefix) && /^#[\da-f]{6}$/u.test(identity.slice(containPrefix.length)))

export const checkPrompt = (text: string) => {
    if (typeof text === 'string' && text.length > 1024) {
        throw new RangeError('Image descriptions must fit in 1024 UTF-16 units')
    }
    if (typeof text !== 'string' || !text.trim()) {
        throw new TypeError('Provide a non-empty image description')
    }
}

export class ClipTokenLimit extends RangeError {
    readonly code = 'ERR_AI_TOKEN_LIMIT'

    constructor() {
        super('CLIP supports at most 77 tokens including special tokens')
    }
}

export const checkedVector = (value: unknown) => {
    if (!(value instanceof Float32Array) || value.length !== dimensions) {
        throw new TypeError('Unexpected image embedding dimensions')
    }
    const vector = new Float32Array(value)
    if (!isUnitVector(vector)) {
        throw new RangeError('Expected a finite unit embedding')
    }
    return vector
}
