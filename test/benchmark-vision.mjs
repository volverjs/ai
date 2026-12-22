import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import { cpus } from 'node:os'
import { resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { AutoImageProcessor, AutoModel, env, LogLevel, RawImage } from '@huggingface/transformers'
import { models } from '../src/models.ts'
import { segment } from '../src/workers/imageMatte.ts'

const weights = {
    'BritishWerewolf/U-2-Netp': '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8',
    'Xenova/modnet': '07c308cf0fc7e6e8b2065a12ed7fc07e1de8febb7dc7839d7b7f15dd66584df9',
}
const cup = `<path d="M330 116 C488 94 451 267 327 252" fill="none" stroke="#7a3025" stroke-width="26"/>
    <path d="M112 92 H359 L345 277 Q340 316 304 316 H167 Q125 315 122 277 Z" fill="url(#ceramic)"/>
    <ellipse cx="235" cy="92" rx="124" ry="23" fill="#9c4939"/>
    <ellipse cx="235" cy="93" rx="114" ry="17" fill="#41211d"/>`
const spokes = Array.from({ length: 16 }, (_, i) =>
    `<path d="M256 66 V446" transform="rotate(${i * 11.25} 256 256)"/>`).join('')
const hair = Array.from({ length: 20 }, (_, i) =>
    `<path d="M200 86 Q${100 + i * 6} ${42 - i} ${55 + i * 5} ${200 + i * 5}"/>`).join('')
const cases = [
    ['handle', 512, 384, cup],
    ['spokes', 512, 512, `<g fill="none" stroke="#213343" stroke-width="2">${spokes}
        <circle cx="256" cy="256" r="190" stroke-width="32"/></g><circle cx="256" cy="256" r="31"/>`],
    ['strands', 384, 512, `<path fill="#285275" d="M25 512 Q31 361 145 350 H245 Q360 354 368 512Z"/>
        <g fill="none" stroke="#281a13" stroke-width="2">${hair}</g>
        <ellipse cx="190" cy="199" rx="106" ry="146" fill="#281a13"/>
        <path d="M159 284 H221 V353 Q189 393 159 353Z" fill="#a16749"/>
        <ellipse cx="200" cy="212" rx="81" ry="109" fill="#cc906c"/>
        <path d="M112 200 Q89 67 212 80 Q280 100 284 175 L246 127 Q179 184 112 200" fill="#281a13"/>
        <ellipse cx="172" cy="207" rx="7" ry="4"/><ellipse cx="234" cy="207" rx="7" ry="4"/>
        <path d="M180 268 Q203 287 225 268" stroke="#883e35" stroke-width="5" fill="none"/>`],
    ['alpha', 512, 384, cup],
]

const fixture = async ([name, width, height, shape]) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
        <defs><linearGradient id="ceramic"><stop stop-color="#893523"/><stop offset="0.4" stop-color="#ed7953"/>
        <stop offset="1" stop-color="#7a3025"/></linearGradient></defs>${shape}</svg>`
    const { data } = (await RawImage.fromBlob(new Blob([svg]))).rgba()
    const expected = new Uint8ClampedArray(width * height)
    for (let i = 0; i < expected.length; i++) {
        const offset = i * 4
        const coverage = data[offset + 3] / 255
        const x = i % width
        const opacity = name === 'alpha' ? [0, 128, 255][Math.floor(x / 32) % 3] : 255
        for (let c = 0; c < 3; c++) {
            const background = 190 + c * 15 + Math.floor(x / 32)
            data[offset + c] = opacity ? coverage * data[offset + c] + (1 - coverage) * background : 0
        }
        data[offset + 3] = opacity
        expected[i] = coverage * opacity
    }
    return { name, width, height, data, expected }
}

const atEdge = (mask, i, width) => {
    const inside = mask[i] >= 128
    const x = i % width
    for (let shift = -2; shift <= 2; shift++) {
        const vertical = i + shift * width
        if (vertical >= 0 && vertical < mask.length && (mask[vertical] >= 128) !== inside) {
            return true
        }
        if (x + shift >= 0 && x + shift < width && (mask[i + shift] >= 128) !== inside) {
            return true
        }
    }
    return false
}

const score = ({ name, data, expected, width }, output) => {
    let intersection = 0
    let union = 0
    let edgeError = 0
    let edgePixels = 0
    let error = 0
    for (const [i, value] of expected.entries()) {
        const offset = i * 4 + 3
        const alpha = output[offset]
        assert(alpha <= data[offset], 'A source pixel became more opaque')
        if (alpha >= 128 && value >= 128) {
            intersection++
        }
        if (alpha >= 128 || value >= 128) {
            union++
        }
        const delta = Math.abs(alpha - value) / 255
        error += delta
        if (atEdge(expected, i, width)) {
            edgeError += delta
            edgePixels++
        }
    }
    assert(union && edgePixels)
    return { name, iou: intersection / union, alphaMae: error / expected.length, edgeMae: edgeError / edgePixels, edgePixels }
}

const run = async (mirror, id) => {
    assert(Object.hasOwn(weights, id))
    const { revision, weightsBytes, dtype } = models[id]
    const root = resolve(await realpath(mirror), id, 'resolve', revision)
    const file = resolve(root, 'onnx/model.onnx')
    assert.equal(await realpath(file), file)
    const bytes = await readFile(file)
    assert.equal(bytes.length, weightsBytes)
    assert.equal(createHash('sha256').update(bytes).digest('hex'), weights[id])
    env.allowRemoteModels = false
    env.useFSCache = false
    env.logLevel = LogLevel.NONE
    const fixtures = await Promise.all(cases.map(fixture))
    const options = { local_files_only: true, device: 'cpu', dtype, session_options: { intraOpNumThreads: 4 } }
    const processor = await AutoImageProcessor.from_pretrained(root, options)
    const model = await AutoModel.from_pretrained(root, options)
    const signal = new AbortController().signal
    const results = []
    const rounds = []
    try {
        for (let round = 0; round < 4; round++) {
            let elapsedMs = 0
            for (const sample of fixtures) {
                const pixels = { width: sample.width, height: sample.height, data: sample.data.slice() }
                const start = performance.now()
                await segment(model, processor, pixels, signal)
                elapsedMs += performance.now() - start
                const metrics = score(sample, pixels.data)
                if (!round) {
                    results.push(metrics)
                }
            }
            rounds.push({ elapsedMs: Math.round(elapsedMs), peakRssKiB: process.resourceUsage().maxRSS })
        }
        console.log(JSON.stringify({ id, revision, cpu: cpus()[0].model, node: process.version, results, rounds }))
    }
    finally {
        await model.dispose()
    }
}

const [mirror, modelId] = process.argv.slice(2)
assert(mirror, 'Pass a local model mirror as described in test/VISION.md')
if (modelId) {
    await run(mirror, modelId)
}
else {
    for (const id of Object.keys(weights)) {
        execFileSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), mirror, id], { stdio: 'inherit' })
    }
}
