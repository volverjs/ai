import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { gunzipSync } from 'node:zlib'

// Amazon Berkeley Objects, Amazon.com, CC BY 4.0. See VISUAL_SEARCH.md for attribution and limits.
const [, , action, parent] = process.argv
assert(action === '--download' && parent, 'Explicit download only: --download <existing private directory>')
const base = 'https://amazon-berkeley-objects.s3.amazonaws.com/'
const hash = input => createHash('sha256').update(input).digest('hex')
const download = async (path, limit) => {
    const response = await fetch(base + path, {
        headers: { 'User-Agent': 'dataset-evaluation' },
        redirect: 'error',
        credentials: 'omit',
        signal: AbortSignal.timeout(60000),
    })
    assert.equal(response.status, 200)
    const parts = []
    let size = 0
    for await (const part of response.body) {
        size += part.length
        assert(size <= limit)
        parts.push(part)
    }
    assert(size > 0)
    return Buffer.concat(parts)
}
const lines = bytes => gunzipSync(bytes, { maxOutputLength: 128 * 1024 * 1024 }).toString().trimEnd().split(/\r?\n/u)
const categories = ['CHAIR', 'SOFA', 'TABLE', 'LAMP', 'STOOL_SEATING', 'OTTOMAN', 'PILLOW', 'PLANTER', 'CABINET', 'DESK', 'SHELF', 'VASE']
const files = []
const digest = createHash('sha256')
for (const part of '0123456789abcdef') {
    const bytes = await download(`listings/metadata/listings_${part}.json.gz`, 6000000)
    digest.update(bytes)
    files.push(bytes)
}
assert.equal(digest.digest('hex'), 'a90afc332545138b584e21ca6c96d83361e80ea012619ee89e3d6ceb53a5f817')
const candidates = []
const spins = new Map()
const images = new Map()
for (const file of files) {
    for (const line of lines(file)) {
        const { item_id: item, spin_id: id, main_image_id: main, product_type: types } = JSON.parse(line)
        const kind = types?.[0]?.value
        if (!categories.includes(kind) || !main || !/^[a-z0-9]{8}$/u.test(id) || !/^[A-Z0-9]{10}$/u.test(item)) {
            continue
        }
        candidates.push({ item, kind, id, main, order: hash(`abo-visual-1:${id}`) })
        spins.set(id, {})
        images.set(main, undefined)
    }
}
files.length = 0
const csv = async (name, expected) => {
    const data = await download(`${name}/metadata/${name}.csv.gz`, 8000000)
    assert.equal(hash(data), expected)
    return lines(data).slice(1)
}
for (const row of await csv('images', '915263ef354d7a5d3503e899e610082f510c0011cccd5b4dc4f4c5efa86ef539')) {
    const [main, , , path] = row.split(',')
    if (images.has(main) && /^[a-f0-9]{2}\/[a-f0-9]{8}\.jpg$/u.test(path)) {
        images.set(main, `images/small/${path}`)
    }
}
for (const row of await csv('spins', '0da9f44c7f684aee1a43dc0eb05dbe2d3941e376dc9400d2663242dfd67e5132')) {
    const [id, angle, image, height, width, path] = row.split(',')
    if (!spins.has(id) || !['0', '18'].includes(angle) || !(+height > 0 && +height <= 4096 && +width > 0 && +width <= 4096)) {
        continue
    }
    if (path === `${id.slice(0, 2)}/${id}/${id}_${angle.padStart(2, '0')}.jpg`) {
        spins.get(id)[angle] = { image, path: `spins/original/${path}` }
    }
}
const used = new Set()
const selected = []
candidates.sort((a, b) => a.order.localeCompare(b.order))
for (const kind of categories) {
    let count = 0
    for (const row of candidates.filter(row => row.kind === kind)) {
        const { id, item, main } = row
        const { 0: front, 18: side } = spins.get(id)
        const catalog = images.get(main)
        if (!front || !side || !catalog) {
            continue
        }
        const keys = [id, item, main, front.image, side.image]
        if (new Set(keys).size !== keys.length || keys.some(k => used.has(k))) {
            continue
        }
        keys.forEach(k => used.add(k))
        const role = count < 20 ? 'gallery' : count < 30 ? 'heldout' : 'new'
        const views = { front: front.path }
        if (role === 'gallery') {
            views.side = side.path
        }
        if (role !== 'heldout') {
            views.catalog = catalog
        }
        selected.push({ id, kind, role, views, order: hash(`abo-order-1:${id}`) })
        if (++count === 40) {
            break
        }
    }
    assert.equal(count, 40)
}
selected.sort((a, b) => a.order.localeCompare(b.order))
const target = await mkdtemp(join(await realpath(parent), 'abo-'))
console.log('Sample directory:', target)
for (const fresh of [false, true]) {
    const rows = selected.filter(r => (r.role === 'new') === fresh)
    const labels = JSON.stringify(rows.map(r => [r.id, r.kind, r.role]))
    assert.equal(hash(labels), fresh ? 'fc27e0daaef0b48d276264167d9183562c1d74741705b0e6966db8f9d26e297a' : '7f26c014737d6dfc6af01cdd38c257dc3b26a90cd4bba6eb92b931c007ad3c49')
    const contents = createHash('sha256')
    for (const { id, views } of rows) {
        for (const [view, key] of Object.entries(views)) {
            const bytes = await download(key, 2500000)
            contents.update(hash(bytes))
            const folder = join(target, id, view)
            await mkdir(folder, { recursive: true, mode: 0o700 })
            await writeFile(join(folder, 'image.jpg'), bytes, { flag: 'wx', mode: 0o600 })
        }
    }
    assert.equal(contents.digest('hex'), fresh ? 'd14adcd10d82db1f2363bb990006168924f0bde2b5443f5eb841a9876a1c40f0' : '943372cabb2ad3d81e37f3160e937b9dbfa65d778fcfc0c5ae719c81c1a707ea')
    await writeFile(join(target, fresh ? 'new.json' : 'labels.json'), labels, { flag: 'wx', mode: 0o600 })
}
console.log('Verified 1,080 distinct files. Keep the corpus private and outside the checkout.')
