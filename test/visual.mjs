import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import process from 'node:process'
import { ImageSearch as BrowserSearch } from '@volverjs/ai'
import { ImageEmbedding, ImageSearch } from '@volverjs/ai/node'
import sharp from 'sharp'

const modelPath = process.argv[2]
assert(modelPath, 'Pass a verified local mirror with clip-vision and clip-text')
const shapes = {
    circle: '<circle cx="128" cy="128" r="85"/>',
    square: '<rect x="43" y="43" width="170" height="170"/>',
    triangle: '<polygon points="128,33 33,211 223,211"/>',
}
const items = []
for (const color of ['red', 'blue', 'green', 'yellow']) {
    for (const [name, shape] of Object.entries(shapes)) {
        const svg = `<svg width="256" height="256" xmlns="http://www.w3.org/2000/svg"><rect width="256" height="256" fill="white"/><g fill="${color}">${shape}</g></svg>`
        const image = await sharp(Buffer.from(svg)).png().toBuffer()
        const hash = createHash('sha256').update(image).digest('hex')
        items.push({ id: items.length, image, hash, query: `a ${color} ${name} on a white background` })
    }
}

const encoder = new ImageEmbedding({ modelPath })
const index = new ImageSearch(encoder)
const keys = { id: 'id', fingerprint: 'hash' }
const selection = { ...keys, image: 'image' }
const start = performance.now()
let data
let imageHits = 0
let textHits = 0
try {
    assert.equal(await index.index(items, selection), items.length)
    assert(encoder.visionReady && !encoder.textReady)
    const indexed = performance.now()
    assert.equal(index.vectorBytes, 512 * 4 * items.length)
    console.log('Visual index (cold, ms)', Math.round(indexed - start), 'bytes', index.vectorBytes)
    data = await index.exportIndex()
    assert.equal(data.byteLength, 80 + items.length * (32 + 512 * 4))
    const invalid = { ...items[1], image: Buffer.from([255, 216, 255, 0]) }
    await assert.rejects(index.index([items[0], invalid], selection), { code: 'ERR_AI_IMAGE_INVALID' })
    assert.deepEqual(await index.exportIndex(), data)
    for (const { id, image } of items) {
        const resized = await sharp(image).resize(180, 180).jpeg({ quality: 72 }).toBuffer()
        const [hit] = await index.search(resized, { topK: 1 })
        assert(Number.isFinite(hit.score) && hit.score <= 1)
        imageHits += Number(hit.id === id)
    }
    const triangle = items[2].image
    const oriented = await sharp(triangle).rotate(270).withMetadata({ orientation: 6 }).png().toBuffer()
    assert((await index.search(oriented))[0].score > 0.99)
    const transparent = await sharp({ create: { width: 1, height: 1, channels: 4, background: '#ff00ff00' } }).png().toBuffer()
    const gray = await sharp({ create: { width: 1000, height: 1, channels: 3, background: '#808080' } }).webp({ lossless: true }).toBuffer()
    assert.deepEqual((await encoder.embedImage(transparent)).output, (await encoder.embedImage(gray)).output)
    const whiteRing = await sharp(Buffer.from('<svg width="256" height="256" xmlns="http://www.w3.org/2000/svg"><circle cx="128" cy="128" r="85" stroke="white" stroke-width="18" fill="none"/></svg>')).png().toBuffer()
    const blank = await sharp(whiteRing).flatten({ background: 'white' }).png().toBuffer()
    const composited = await sharp(whiteRing).flatten({ background: '#808080' }).png().toBuffer()
    await index.index([{ id: 'blank', image: blank }, { id: 'ring', image: composited }], { id: 'id', image: 'image' })
    const [match, other] = await index.search(whiteRing)
    assert.equal(match.id, 'ring')
    assert(match.score > 0.98 && match.score > other.score + 0.05)
    assert(!encoder.textReady)
}
finally {
    index.clear()
    await encoder.terminate()
}

const contained = new ImageEmbedding({ modelPath, fit: 'contain', background: '#2674AA' })
try {
    const wide = await sharp(items[0].image).extend({ left: 91, right: 100, background: 'white' }).png().toBuffer()
    const padded = await sharp(wide).extend({ top: 95, bottom: 96, background: '#2674aa' }).png().toBuffer()
    const full = new ImageSearch(contained)
    await assert.rejects(full.importIndex(data, items, keys), /different encoder/)
    assert(!contained.visionReady && !contained.textReady)
    await full.index([{ id: 1, image: wide }], { id: 'id', image: 'image' })
    const [hit] = await full.search(padded)
    assert(hit.score > 0.99999)
    assert(!contained.textReady)
}
finally {
    await contained.terminate()
}

// Exercise the browser index with a real CPU text tower and no image data or vision calls.
const text = new ImageEmbedding({ modelPath })
const browser = new BrowserSearch({
    indexIdentity: text.indexIdentity,
    embedImage: async () => assert.fail('Unexpected vision request'),
    embedText: (query, options) => text.embedText(query, options),
})
try {
    const metadata = items.map(({ id, hash }) => ({ id, hash })).reverse()
    await browser.importIndex(data, metadata, keys)
    assert.equal((await browser.exportIndex()).byteLength, data.byteLength)
    assert(!text.visionReady && !text.textReady)
    await assert.rejects(text.embedText('word '.repeat(80)), { code: 'ERR_AI_TOKEN_LIMIT' })
    for (const item of items) {
        const [hit] = await browser.search(item.query, { topK: 1 })
        assert(Number.isFinite(hit.score) && hit.score <= 1)
        textHits += Number(hit.id === item.id)
    }
    assert(text.textReady && !text.visionReady)
}
finally {
    await text.terminate()
}
console.log('Synthetic visual top-1', { total: items.length, imageHits, textHits })
assert.equal(imageHits, items.length)
assert.equal(textHits, items.length)
console.log('PASS: image and text retrieval, EXIF, alpha, failed rebuild, token limit, cold snapshot import and separate CLIP towers')
