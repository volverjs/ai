import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import process from 'node:process'
import { MessageChannel, receiveMessageOnPort } from 'node:worker_threads'
import { RemoveBackground } from '@volverjs/ai/node'
import sharp from 'sharp'

const modelPath = process.argv[2]
assert(modelPath, 'Pass the root of a pinned local model mirror')
const width = 384
const height = 256
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="384" height="256">
  <rect x="16" width="368" height="256" fill="white"/>
  <circle cx="192" cy="128" r="100" fill="#146fc4"/>
  <rect x="8" width="8" height="256" fill="black" opacity="0.5"/>
</svg>`
const fixture = sharp(Buffer.from(svg))
const png = await fixture.clone().png().toBuffer()
const truncated = png.subarray(0, png.indexOf('IDAT') + 20)
assert.equal((await sharp(truncated).metadata()).width, width)
const jpeg = await fixture.clone().withMetadata({ orientation: 6 }).jpeg().toBuffer()
const webp = await fixture.clone().webp().toBuffer()
const cmyk = await fixture.clone().flatten().toColourspace('cmyk').jpeg().toBuffer()
const grayscale = await fixture.clone().toColourspace('b-w').png().toBuffer()
const sixteenBit = await fixture.clone().toColourspace('rgb16').png().toBuffer()
assert.equal((await sharp(cmyk).metadata()).space, 'cmyk')
assert.equal((await sharp(grayscale).metadata()).space, 'b-w')
assert.equal((await sharp(sixteenBit).metadata()).depth, 'ushort')
const frames = Buffer.alloc(64 * 128 * 3).fill(255, 0, 64 * 64 * 3)
const animated = await sharp(frames, { raw: { width: 64, height: 128, channels: 3, pageHeight: 64 } }).webp({ delay: [120, 120] }).toBuffer()
// One ANMF frame is still animated WebP, even when libvips reports pages: 1.
const lastFrame = animated.lastIndexOf('ANMF')
assert(lastFrame > animated.indexOf('ANMF'))
const singleFrame = Buffer.from(animated.subarray(0, lastFrame))
singleFrame.writeUInt32LE(singleFrame.length - 8, 4)
assert.equal((await sharp(singleFrame).metadata()).pages, 1)
// APNG declares two frames in an acTL chunk directly after the PNG header.
const apng = Buffer.concat([png.subarray(0, 33), Buffer.from('000000086163544c0000000200000000f38d9370', 'hex'), png.subarray(33)])
const wide = await sharp({ create: { width: 8193, height: 8, channels: 3, background: 'white' } }).png().toBuffer()
const strip = await sharp({ create: { width: 512, height: 1, channels: 3, background: 'white' } }).png().toBuffer()
const oversized = await sharp({ create: { width: 4097, height: 4096, channels: 3, background: 'white' } }).png().toBuffer()

const verify = async (result, format, rotated = false) => {
    assert.equal(result.status, 'result')
    assert(Buffer.isBuffer(result.output))
    const meta = await sharp(result.output).metadata()
    assert.equal(meta.format, format)
    assert.equal(meta.width, rotated ? height : width)
    assert.equal(meta.height, rotated ? width : height)
    assert.equal(meta.orientation, undefined)
    if (!rotated) {
        const data = await sharp(result.output).raw().toBuffer()
        assert.equal(data.length, width * height * 4)
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < 16; x++) {
                const i = 4 * (y * width + x)
                assert(data[i + 3] <= (x < 8 ? 0 : 128))
                if (!data[i + 3] && format === 'png') {
                    assert.equal(data.readUInt32BE(i), 0)
                }
            }
        }
    }
}

const verifyPixels = async (remover, input, reference, refineEdges) => {
    const { data, info } = await sharp(reference.output).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const [pixels, mask] = await Promise.all([
        remover.predictPixels(input, { refineEdges }),
        remover.predictMask(input, { refineEdges }),
    ])
    assert.notEqual(pixels.key, mask.key)
    for (const [result, channels] of [[pixels, 4], [mask, 1]]) {
        assert.equal(result.status, 'result')
        const output = result.output
        assert.deepEqual([output.width, output.height, output.channels], [info.width, info.height, channels])
        assert(Buffer.isBuffer(output.data))
        assert.equal(output.data.length, info.width * info.height * channels)
        assert.equal(output.data.byteOffset, 0)
        assert.equal(output.data.buffer.byteLength, output.data.length)
    }
    assert(pixels.output.data.equals(data))
    for (let i = 0; i < mask.output.data.length; i++) {
        assert.equal(mask.output.data[i], data[4 * i + 3])
        if (!mask.output.data[i]) {
            assert.equal(pixels.output.data.readUInt32LE(4 * i), 0)
        }
    }
    const { port1, port2 } = new MessageChannel()
    try {
        for (const { output } of [pixels, mask]) {
            const copy = Buffer.from(output.data)
            port1.postMessage(output, [output.data.buffer])
            assert.equal(output.data.byteLength, 0)
            const { message } = receiveMessageOnPort(port2)
            assert(message.data instanceof Uint8Array && !Buffer.isBuffer(message.data))
            assert.equal(message.data.buffer.byteLength, copy.length)
            assert(copy.equals(message.data))
        }
    }
    finally {
        port1.close()
        port2.close()
    }
}

for (const model of ['BritishWerewolf/U-2-Netp', 'Xenova/modnet']) {
    const remover = new RemoveBackground({ model, modelPath, device: 'cpu', maxPending: 2 })
    try {
        const start = performance.now()
        const abort = new AbortController()
        const first = remover.init({ signal: abort.signal })
        const second = remover.init()
        abort.abort()
        await assert.rejects(first, { name: 'AbortError' })
        await second
        const initialized = performance.now()
        assert(remover.ready)
        for (const invalid of [png.subarray(0, 10), truncated, animated, singleFrame, apng]) {
            await assert.rejects(remover.predict(invalid), { code: 'ERR_AI_IMAGE_INVALID', message: 'Cannot decode the image. Choose a valid, supported image.' })
        }
        for (const input of [wide, oversized]) {
            await assert.rejects(remover.predict(input), { code: 'ERR_AI_IMAGE_LIMIT', message: /16,777,216 pixels/ })
        }
        await assert.rejects(remover.predictBatch([strip]).next(), { code: 'ERR_AI_IMAGE_ASPECT_RATIO' })
        await assert.rejects(remover.predictMask(strip), { code: 'ERR_AI_IMAGE_ASPECT_RATIO' })
        await assert.rejects(remover.predictPixels(wide), { code: 'ERR_AI_IMAGE_LIMIT' })
        await assert.rejects(remover.predictMask(truncated), { code: 'ERR_AI_IMAGE_INVALID' })
        const copy = Buffer.from(png)
        const a = remover.predict(copy)
        copy.fill(0)
        const b = remover.predict(new Uint8Array(jpeg), { type: 'image/webp', quality: 0.9 })
        await assert.rejects(remover.predict(png), { code: 'ERR_AI_BUSY' })
        const [one, two] = await Promise.all([a, b])
        await verify(one, 'png')
        await verify(two, 'webp', true)
        const controller = new AbortController()
        const cancelled = remover.predict(png, { signal: controller.signal })
        controller.abort()
        await assert.rejects(cancelled, { name: 'AbortError' })
        let count = 0
        for await (const item of remover.predictBatch([png, webp])) {
            assert.equal(item.index, count++)
            await verify(item, 'png')
            if (item.index === 0) {
                assert.deepEqual(item.output, one.output)
            }
        }
        assert.equal(count, 2)
        const refined = await remover.predict(png, { refineEdges: true })
        await verify(refined, 'png')
        assert.notDeepEqual(refined.output, one.output)
        await verifyPixels(remover, png, one, false)
        await verifyPixels(remover, png, refined, true)
        await verifyPixels(remover, jpeg, await remover.predict(jpeg, { refineEdges: true }), true)
        await verifyPixels(remover, webp, await remover.predict(webp), false)
        for (const input of [cmyk, grayscale, sixteenBit]) {
            const srgb = await sharp(input).toColourspace('srgb').ensureAlpha().raw().toBuffer()
            const { output } = await remover.predictPixels(input)
            assert.equal(output.data.length, srgb.length)
            for (let i = 0; i < srgb.length; i += 4) {
                assert(output.data[i + 3] <= srgb[i + 3])
                assert.equal(output.data.readUIntBE(i, 3), output.data[i + 3] ? srgb.readUIntBE(i, 3) : 0)
            }
        }
        await verify(await remover.predict(jpeg, { refineEdges: true, type: 'image/webp' }), 'webp', true)
        for await (const item of remover.predictBatch([png, png], { refineEdges: true })) {
            assert.deepEqual(item.output, refined.output)
        }
        assert.deepEqual((await remover.predict(png, { refineEdges: false })).output, one.output)
        console.log('PASS:', model, 'CPU init (ms)', Math.round(initialized - start), 'PNG, JPEG orientation, WebP, RGBA and alpha parity, cancellation, retry, batch and optional edge refinement')
    }
    finally {
        await remover.terminate()
    }
    assert(remover.terminated && !remover.ready)
}
