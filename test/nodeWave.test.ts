// @vitest-environment node
import { Buffer } from 'node:buffer'
import { expect, it } from 'vitest'
import { decodeWave, parseWave } from '../src/node/wave'

const chunk = (id: string, bytes: Buffer) => {
    const output = Buffer.alloc(8 + bytes.length + bytes.length % 2)
    output.write(id)
    output.writeUInt32LE(bytes.length, 4)
    bytes.copy(output, 8)
    return output
}
const wave = (...chunks: Buffer[]) => {
    const result = Buffer.concat([Buffer.from('RIFF0000WAVE'), ...chunks])
    result.writeUInt32LE(result.length - 8, 4)
    return result
}
const format = (rate = 16000, channels = 1, bytes = 2) => {
    const fmt = Buffer.alloc(16)
    fmt.writeUInt16LE(bytes === 2 ? 1 : 3)
    fmt.writeUInt16LE(channels, 2)
    fmt.writeUInt32LE(rate, 4)
    fmt.writeUInt32LE(rate * bytes * channels, 8)
    fmt.writeUInt16LE(bytes * channels, 12)
    fmt.writeUInt16LE(bytes * 8, 14)
    return chunk('fmt ', fmt)
}
const payload = chunk('data', Buffer.from([0, 64, 0, 128]))

it('accepts a view with an unaligned offset, unsigned chunk lengths and odd metadata padding', () => {
    const bytes = wave(chunk('JUNK', Buffer.from('abc')), format(), payload, chunk('LIST', Buffer.from('end')))
    const view = Buffer.concat([Buffer.alloc(1), bytes, Buffer.alloc(5)]).subarray(1, -5)
    expect([...decodeWave(parseWave(view))]).toEqual([0.5, -1])
})

it('averages stereo float channels and rejects invalid samples before downmixing', () => {
    const data = Buffer.alloc(16)
    data.writeFloatLE(0.75)
    data.writeFloatLE(-0.25, 4)
    data.writeFloatLE(-1, 8)
    const decode = () => decodeWave(parseWave(wave(format(16000, 2, 4), chunk('data', data))))
    expect([...decode()]).toEqual([0.25, -0.5])
    for (const bad of [Number.NaN, Infinity, -Infinity, 2]) {
        data.writeFloatLE(bad)
        expect(decode).toThrow(RangeError)
    }
    data.fill(0)
    expect(decode).toThrow('silence')
})

it.each([2, 4])('reads extensible WAV with %i-byte samples and checks the full subtype GUID', (bytes) => {
    const fmt = Buffer.alloc(40)
    format(16000, 2, bytes).copy(fmt, 0, 8)
    fmt.writeUInt16LE(0xFFFE, 0)
    fmt.writeUInt16LE(22, 16)
    fmt.writeUInt16LE(bytes * 8, 18)
    fmt.writeUInt32LE(3, 20)
    fmt.writeUInt32LE(bytes === 2 ? 1 : 3, 24)
    Buffer.from('00001000800000aa00389b71', 'hex').copy(fmt, 28)
    const audio = Buffer.alloc(bytes * 2)
    if (bytes === 2) {
        audio.writeInt16LE(16384)
    }
    else {
        audio.writeFloatLE(0.5)
    }
    const parse = (input: Buffer) => parseWave(wave(chunk('fmt ', input), chunk('data', audio)))
    expect([...decodeWave(parse(fmt))]).toEqual([0.25])
    for (const index of [16, 18, 20, 24, 26, 39]) {
        const changed = Buffer.from(fmt)
        changed[index] ^= 0x7F
        expect(() => parse(changed)).toThrow()
    }
    expect(() => parse(fmt.subarray(0, 39))).toThrow()
})

it.each([8000, 11025, 16000, 22050, 44100, 48000])('converts %i Hz to mono speech without a pitch or duration change', (rate) => {
    const data = Buffer.alloc(rate * 2)
    for (let i = 0; i < rate; i++) {
        data.writeInt16LE(Math.round(16384 * Math.sin(2 * Math.PI * 440 * i / rate)), i * 2)
    }
    const pcm = decodeWave(parseWave(wave(format(rate), chunk('data', data))))
    expect(pcm.length).toBe(16000)
    let error = 0
    for (let i = 50; i < pcm.length - 50; i++) {
        error += Math.abs(pcm[i] - 0.5 * Math.sin(2 * Math.PI * 440 * i / 16000))
    }
    expect(error / pcm.length).toBeLessThan(0.005)
})

it('attenuates frequencies above the output Nyquist limit instead of folding them into speech', () => {
    const data = Buffer.alloc(9600)
    for (let i = 0; i < 4800; i++) {
        data.writeInt16LE(Math.round(16384 * Math.sin(2 * Math.PI * 12000 * i / 48000)), i * 2)
    }
    const pcm = decodeWave(parseWave(wave(format(48000), chunk('data', data))))
    expect(pcm.slice(16, -16).every(sample => Math.abs(sample) < 0.01)).toBe(true)
})

it('counts empty metadata chunks toward the 1024-chunk limit', () => {
    const empty = chunk('JUNK', Buffer.alloc(0))
    const metadata = Array.from<Buffer>({ length: 1022 }).fill(empty)
    expect(parseWave(wave(...metadata, format(), payload)).data).toEqual(payload.subarray(8))
    expect(() => parseWave(wave(...metadata, empty, format(), payload))).toThrow('Invalid WAV chunk header')
})

it('rejects unsupported codecs, invalid frame counts, ambiguous or overflowing WAV chunks', () => {
    const huge = Buffer.from(payload)
    huge.writeUInt32LE(0xFFFFFFFF, 4)
    const invalid = [
        Buffer.from('not a wave'),
        wave(),
        wave(format()),
        wave(payload, format()),
        wave(format(), huge),
        wave(format(), format(), payload),
        wave(format(), payload, payload),
        wave(format(), chunk('data', Buffer.alloc(3))),
        wave(format(7999), payload),
        wave(format(48001), payload),
        wave(format(16000, 3), payload),
        wave(format(), chunk('data', Buffer.alloc(0))),
        wave(format(8000), chunk('data', Buffer.alloc(8000 * 300 * 2 + 2))),
        wave(format(), payload, Buffer.alloc(7)),
        wave(format(), payload, chunk('JUNK', Buffer.alloc(1)).subarray(0, -1)),
    ]
    for (const offset of [4, 8, 20, 28, 32, 34]) {
        const bytes = wave(format(), payload)
        bytes[offset] ^= 0x7F
        invalid.push(bytes)
    }
    for (const bytes of invalid) {
        expect(() => parseWave(bytes)).toThrow()
    }
})
