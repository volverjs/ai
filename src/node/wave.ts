import type { Buffer } from 'node:buffer'
import { checkLength, checkSamples } from '../speech.js'
import { TRANSCRIPTION_SAMPLE_RATE } from '../types/transcription.js'

export type Wave = { data: Buffer, channels: number, rate: number, bytes: number }

const subtype = (chunk: Buffer, channels: number, bits: number) => {
    // WAVE_FORMAT_EXTENSIBLE stores the actual codec in a 16-byte subtype GUID.
    if (chunk.length < 40 || chunk.readUInt16LE(16) !== chunk.length - 18 || chunk.readUInt16LE(18) !== bits
        || chunk.toString('hex', 28, 40) !== '00001000800000aa00389b71') {
        throw new RangeError('Invalid extensible WAV format')
    }
    const mask = chunk.readUInt32LE(20)
    if (mask && mask.toString(2).replaceAll('0', '').length !== channels) {
        throw new RangeError('Inconsistent WAV channel mask')
    }
    return chunk.readUInt32LE(24)
}

const format = (chunk: Buffer) => {
    if (chunk.length < 16) {
        throw new RangeError('Truncated WAV format')
    }
    const tag = chunk.readUInt16LE(0)
    const channels = chunk.readUInt16LE(2)
    const rate = chunk.readUInt32LE(4)
    const bits = chunk.readUInt16LE(14)
    const bytes = bits / 8
    const codec = tag === 0xFFFE ? subtype(chunk, channels, bits) : tag
    if (!((codec === 1 && bytes === 2) || (codec === 3 && bytes === 4)) || ![1, 2].includes(channels) || rate < 8000 || rate > 48000) {
        throw new RangeError('Use mono or stereo WAV, PCM16 or float32, at 8 to 48 kHz')
    }
    if (chunk.readUInt16LE(12) !== channels * bytes || chunk.readUInt32LE(8) !== rate * channels * bytes) {
        throw new RangeError('Inconsistent WAV frame size or byte rate')
    }
    return { channels, rate, bytes }
}

// Bound header work on the caller's event loop. Decode only the admitted data chunk in the child.
export const parseWave = (input: Buffer): Wave => {
    if (input.length < 12 || input.toString('latin1', 0, 4) !== 'RIFF' || input.toString('latin1', 8, 12) !== 'WAVE') {
        throw new TypeError('Expected WAV bytes or mono Float32Array at 16 kHz')
    }
    if (input.readUInt32LE(4) !== input.length - 8) {
        throw new RangeError('Invalid WAV length')
    }
    let info: ReturnType<typeof format> | undefined
    let data: Buffer | undefined
    let offset = 12
    let chunks = 0
    while (offset < input.length) {
        chunks++
        if (chunks > 1024 || offset + 8 > input.length) {
            throw new RangeError('Invalid WAV chunk header')
        }
        const name = input.toString('latin1', offset, offset + 4)
        const length = input.readUInt32LE(offset + 4)
        const start = offset + 8
        offset = start + length + (length % 2)
        if (offset > input.length) {
            throw new RangeError('Truncated WAV chunk')
        }
        if (name === 'fmt ' && !info) {
            info = format(input.subarray(start, start + length))
        }
        else if (name === 'data' && info && !data) {
            data = input.subarray(start, start + length)
        }
        else if (name === 'fmt ' || name === 'data') {
            throw new RangeError('Unexpected or duplicate WAV chunk')
        }
    }
    if (!info || !data || data.length % (info.channels * info.bytes)) {
        throw new RangeError('Expected a complete WAV format and audio frames')
    }
    checkLength(data.length / (info.channels * info.bytes), info.rate)
    return { data, ...info }
}

// Windowed sinc with a lower cutoff when downsampling, so frequencies above 8 kHz do not fold into speech.
const resample = (mono: Float32Array, rate: number) => {
    const step = rate / TRANSCRIPTION_SAMPLE_RATE
    const output = new Float32Array(Math.ceil(mono.length * TRANSCRIPTION_SAMPLE_RATE / rate))
    const cutoff = Math.min(1, 1 / step)
    const radius = 24
    const phases = Array.from({ length: 64 }, (_, phase) => Float32Array.from({ length: 2 * radius }, (_, tap) => {
        const distance = tap - radius + 1 - phase / 64
        const x = Math.PI * distance
        const window = 0.5 + 0.5 * Math.cos(x / radius)
        return window * (x === 0 ? cutoff : Math.sin(x * cutoff) / x)
    }))
    for (let i = 0; i < output.length; i++) {
        const position = i * step
        const center = Math.floor(position)
        const weights = phases[Math.floor((position - center) * phases.length)]
        let sum = 0
        let weight = 0
        for (let j = Math.max(0, center - radius + 1); j < Math.min(mono.length, center + radius + 1); j++) {
            const w = weights[j - center + radius - 1]
            sum += mono[j] * w
            weight += w
        }
        output[i] = sum / weight
    }
    return output
}

export const decodeWave = ({ data, channels, rate, bytes }: Wave) => {
    const mono = new Float32Array(data.length / (channels * bytes))
    for (let i = 0, offset = 0; i < mono.length; i++) {
        let sum = 0
        for (let c = 0; c < channels; c++, offset += bytes) {
            const sample = bytes === 2 ? data.readInt16LE(offset) / 32768 : data.readFloatLE(offset)
            if (!Number.isFinite(sample) || Math.abs(sample) > 1) {
                throw new RangeError('Invalid normalized WAV sample')
            }
            sum += sample
        }
        mono[i] = sum / channels
    }
    const samples = rate === TRANSCRIPTION_SAMPLE_RATE ? mono : resample(mono, rate)
    checkSamples(samples)
    return samples
}
