import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { ImageEmbedding, ImageSearch } from '@volverjs/ai/node'
import sharp from 'sharp'

const [, , modelPath, dataPath, mode = 'center'] = process.argv
assert(modelPath && dataPath && ['center', 'contain', 'pad', 'two', 'pad-two'].includes(mode), 'Pass a verified model mirror, the local ABO sample and center, contain, pad, two or pad-two')
const root = await realpath(dataPath)
const pad = mode.startsWith('pad')
const two = mode.endsWith('two')
const confirmation = process.argv.includes('--confirm')
assert(!confirmation || !two, 'The confirmation only compares single-view indexes')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const read = async (...parts) => {
    const path = join(root, ...parts)
    const stat = await lstat(path)
    assert(stat.isFile() && stat.size <= 2_500_000 && await realpath(path) === path)
    return readFile(path)
}
const labels = await read('labels.json')
assert.equal(sha(labels), '7f26c014737d6dfc6af01cdd38c257dc3b26a90cd4bba6eb92b931c007ad3c49')
const products = JSON.parse(labels).map(([id, kind, role], position) => ({ id, kind, role, position }))
const heldout = products.filter(p => p.role === 'heldout')
const readPhoto = (product, view) => read(product.id, view, 'image.jpg')
const hashes = new Map()
const photo = async (product, view) => {
    const bytes = await readPhoto(product, view)
    assert(sha(bytes) === hashes.get(`${product.id}:${view}`), 'Photograph changed after verification')
    return bytes
}
const verify = async (rows, expected) => {
    const digest = createHash('sha256')
    const views = { gallery: ['front', 'side', 'catalog'], heldout: ['front'], new: ['front', 'catalog'] }
    for (const item of rows) {
        for (const view of views[item.role]) {
            const hash = sha(await readPhoto(item, view))
            hashes.set(`${item.id}:${view}`, hash)
            digest.update(hash)
        }
    }
    assert.equal(digest.digest('hex'), expected)
}
await verify(products, '943372cabb2ad3d81e37f3160e937b9dbfa65d778fcfc0c5ae719c81c1a707ea')
if (confirmation) {
    const additional = await read('new.json')
    assert.equal(sha(additional), 'fc27e0daaef0b48d276264167d9183562c1d74741705b0e6966db8f9d26e297a')
    const fresh = JSON.parse(additional).map(([id, kind, role], i) => ({ id, kind, role, position: products.length + i }))
    await verify(fresh, 'd14adcd10d82db1f2363bb990006168924f0bde2b5443f5eb841a9876a1c40f0')
    products.push(...fresh)
}
assert.equal(new Set(hashes.values()).size, confirmation ? 1080 : 840)
const gallery = products.filter(p => confirmation ? p.role !== 'gallery' : p.role === 'gallery')
const kinds = [...new Set(gallery.map(p => p.kind))]
assert.equal(gallery.length, 240)
assert.equal(kinds.length, 12)
sharp.cache(false)
sharp.concurrency(2)
const prepare = async (item, view) => {
    const input = await photo(item, view)
    if (!pad) {
        return input
    }
    const { width, height } = await sharp(input).metadata()
    if (width === height) {
        return input
    }
    const dx = Math.max(0, height - width)
    const dy = Math.max(0, width - height)
    return sharp(input).extend({
        left: Math.floor(dx / 2),
        right: Math.ceil(dx / 2),
        top: Math.floor(dy / 2),
        bottom: Math.ceil(dy / 2),
        background: 'white',
    }).png().toBuffer()
}

// Recolor only near-white pixels connected to the border. This is a stress test, not a foreground mask.
const backdrop = async (input) => {
    const { data, info: { width, height, channels } } = await sharp(input).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
    assert.equal(channels, 3)
    const queue = new Uint32Array(width * height)
    let count = 0
    const add = (i) => {
        const offset = i * 3
        if (Math.min(data[offset], data[offset + 1], data[offset + 2]) >= 245) {
            data[offset] = 100
            data[offset + 1] = 117
            data[offset + 2] = 140
            queue[count++] = i
        }
    }
    for (let x = 0; x < width; x++) {
        add(x)
        add(x + width * (height - 1))
    }
    for (let y = 0; y < height; y++) {
        add(y * width)
        add((y + 1) * width - 1)
    }
    for (let j = 0; j < count; j++) {
        const i = queue[j]
        if (i % width) {
            add(i - 1)
        }
        if (i % width < width - 1) {
            add(i + 1)
        }
        if (i >= width) {
            add(i - width)
        }
        if (i + width < queue.length) {
            add(i + width)
        }
    }
    assert(count > 0 && count <= queue.length)
    return { input: await sharp(data, { raw: { width, height, channels } }).png().toBuffer(), fraction: count / queue.length }
}

const rows = gallery.flatMap(product => (two ? ['front', 'side'] : ['front']).map((view) => {
    const id = `${product.id}:${view}`
    return { id, view, product, revision: `${mode}:${hashes.get(id)}` }
}))
const encoder = new ImageEmbedding({ modelPath, fit: mode === 'contain' ? 'contain' : 'cover' })
const index = new ImageSearch(encoder)
const selection = { id: 'id', fingerprint: 'revision' }
const results = []
const report = data => console.log(JSON.stringify({ mode, confirmation, ...data }))
const measure = async (task, query, target, extra = {}) => {
    const start = performance.now()
    const hits = await index.search(query, { topK: two ? 10 : 5 })
    const ms = performance.now() - start
    const matches = []
    const seen = new Set()
    for (const { item: { product }, score } of hits) {
        assert(Number.isFinite(score) && score >= -1 && score <= 1)
        if (!seen.has(product.id)) {
            matches.push({ position: product.position, score })
            seen.add(product.id)
        }
        if (matches.length === 5) {
            break
        }
    }
    assert.equal(matches.length, 5)
    results.push({ task, target: target.position, kind: target.kind, matches, ms, ...extra })
}

try {
    const start = performance.now()
    await index.index(rows, { ...selection, image: row => prepare(row.product, row.view) })
    const buildMs = performance.now() - start
    assert.equal(index.size, rows.length)
    assert(encoder.visionReady && !encoder.textReady)
    const data = await index.exportIndex()
    const restoreStart = performance.now()
    await index.importIndex(data, rows, selection)
    report({ images: rows.length, buildMs, restoreMs: performance.now() - restoreStart, vectorBytes: index.vectorBytes, snapshotBytes: data.byteLength })
    for (const item of gallery) {
        if (item.role === 'heldout') {
            continue
        }
        const before = performance.now()
        const query = await prepare(item, 'catalog')
        await measure('catalog', query, item, { prepareMs: performance.now() - before })
        if (two || confirmation) {
            continue
        }
        await measure('quarterTurn', await prepare(item, 'side'), item)
        if (mode === 'center') {
            const input = await photo(item, 'front')
            const { width, height } = await sharp(input).metadata()
            const box = { width: Math.floor(width * 0.65), height: Math.floor(height * 0.65), left: Math.floor(width * 0.1), top: Math.floor(height * 0.1) }
            await measure('jpeg', await sharp(input).resize(160, 160, { fit: 'inside' }).jpeg({ quality: 60 }).toBuffer(), item)
            await measure('crop', await sharp(input).extract(box).png().toBuffer(), item)
            const changed = await backdrop(input)
            await measure('backdrop', changed.input, item, { changed: changed.fraction })
        }
    }
    if (!two && !confirmation) {
        for (const item of heldout) {
            await measure('unseen', await prepare(item, 'front'), item)
        }
        const warm = performance.now()
        await index.search('a photo of furniture')
        report({ firstTextMs: performance.now() - warm })
        for (let repeat = 0; repeat < 5; repeat++) {
            for (const kind of kinds) {
                const noun = { STOOL_SEATING: 'stool', PLANTER: 'plant pot' }[kind] ?? kind.toLowerCase()
                await measure('text', `a photo of ${kind === 'OTTOMAN' ? 'an' : 'a'} ${noun}`, { kind }, { repeat })
            }
        }
    }
    for (const task of new Set(results.map(r => r.task))) {
        const all = results.filter(r => r.task === task)
        const cases = all.filter(r => !r.repeat)
        const times = all.map(r => r.ms + (r.prepareMs ?? 0)).sort((a, b) => a - b)
        const hit = (r, match) => ['unseen', 'text'].includes(task) ? products[match.position].kind === r.kind : match.position === r.target
        const first = cases.filter(r => hit(r, r.matches[0])).length
        const five = cases.filter(r => r.matches.some(m => hit(r, m))).length
        const category = cases.map(r => r.matches.filter(m => products[m.position].kind === r.kind).length).reduce((a, b) => a + b, 0)
        report({ task, n: cases.length, first, five, category, p50: times[Math.ceil(times.length / 2) - 1], p95: times[Math.ceil(times.length * 0.95) - 1] })
    }
    if (process.argv.includes('--details')) {
        report({ results })
    }
}
finally {
    index.clear()
    await encoder.terminate()
}
