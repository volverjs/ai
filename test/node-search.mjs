import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { SemanticSearch as CoreSearch, embeddingIdentity } from '@volverjs/ai'
import { createKeywordSearch, Embedding, InvalidIndexError, SemanticSearch, splitDocumentPage } from '@volverjs/ai/node'

const multilingual = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2'
const english = 'Xenova/all-MiniLM-L6-v2'
const rows = [
    { id: 1, title: 'Where is my package?' },
    { id: 2, title: 'Reset my forgotten password' },
    { id: 3, title: 'Recover a payment' },
]
const options = { id: 'id', fields: ['title'] }
const modelPath = process.argv[2]

const comparePassages = async (model, encoder) => {
    const pages = [
        ['terms', 1, 'Return unopened goods within thirty days.\n\nRefunds go to the original payment card.'],
        ['terms', 2, 'The battery warranty lasts two years.\n\nFor repairs, include form RMA-17.'],
        ['manual', 1, 'Disconnect the power cord before cleaning.\n\nReplace the air filter every six months.'],
        ['manual', 2, 'A flashing red light indicates overheating.\n\nPress the reset switch to restore factory settings.'],
    ]
    const queries = [
        ['RMA-17', 'terms', 2, 'For repairs'],
        ['battery warranty', 'terms', 2, 'The battery'],
        ['air filter', 'manual', 1, 'Replace'],
        ['factory settings', 'manual', 2, 'Press'],
        ['How long can I send my purchase back?', 'terms', 1, 'Return'],
        ['Where will I get my money back?', 'terms', 1, 'Refunds'],
        ['What should I unplug before washing?', 'manual', 1, 'Disconnect'],
        ['Why is the indicator blinking?', 'manual', 2, 'A flashing'],
    ]
    const items = pages.flatMap(([id, number, text]) => splitDocumentPage(id, { number, pageCount: 2, text, source: 'native', width: 800, height: 900, blocks: [] }))
    const search = new SemanticSearch(encoder)
    const selection = { id: 'id', fields: ['text'] }
    const keyword = createKeywordSearch(items, selection)
    assert.equal(await search.index(items, selection), 8)
    const counts = { keyword: 0, semantic: 0, hybrid: 0 }
    for (const [query, doc, page, prefix] of queries) {
        const result = await search.compare(query)
        assert.deepEqual(result.keyword, keyword(query))
        const target = items.find(row => row.documentId === doc && row.page === page && row.text.startsWith(prefix))
        assert(target)
        for (const mode of Object.keys(counts)) {
            counts[mode] += Number(result[mode][0]?.id === target.id)
        }
    }
    assert.equal(keyword('RMA-17')[0].item.page, 2)
    assert(counts.keyword >= 5, 'Keyword retrieval regressed on the annotated fixture')
    assert(counts.semantic >= 6, 'Semantic retrieval regressed on the annotated fixture')
    assert(counts.hybrid >= 6, 'Hybrid retrieval regressed on the annotated fixture')
    const restored = new CoreSearch(encoder)
    await restored.importIndex(await search.exportIndex(), items, selection)
    assert.deepEqual(restored.indexStats, { encoded: 0, reused: items.length })
    console.log(`Document passage top-1 out of ${queries.length} synthetic queries (${model})`, counts)
}

const run = async (model) => {
    const root = await mkdtemp(join(tmpdir(), 'search mirror-'))
    const encoder = new Embedding({ modelPath, model, maxPending: 2 })
    const cold = new Embedding({ modelPath: root, model })
    const wrong = new Embedding({ modelPath: root, model: model === english ? multilingual : english })
    const query = model === english ? 'lost password' : 'ho dimenticato la password'
    try {
        assert.equal(encoder.indexIdentity, embeddingIdentity(model))
        await Promise.all([encoder.init(), encoder.init()])
        const texts = rows.map(row => row.title)
        const inputs = [...texts]
        const pending = encoder.embed(inputs)
        inputs.fill('changed')
        const { output } = await pending
        assert.equal(output.length, rows.length)
        for (const [i, vector] of output.entries()) {
            assert(vector instanceof Float32Array && vector.length === 384)
            assert(Math.abs(Math.hypot(...vector) - 1) < 0.0001)
            const single = (await encoder.embed(texts[i])).output[0]
            assert(single.reduce((dot, v, j) => dot + v * vector[j], 0) > 0.95)
        }
        const controller = new AbortController()
        const active = encoder.embed(texts, { signal: controller.signal })
        const next = encoder.embed(query)
        controller.abort()
        await assert.rejects(active, { name: 'AbortError' })
        await assert.rejects(encoder.embed('excess'), { code: 'ERR_AI_BUSY' })
        assert.equal((await next).output.length, 1)

        const index = new SemanticSearch(encoder)
        await index.index(rows, { ...options, batchSize: 2 })
        const scores = await index.compare(query)
        assert.equal(scores.semantic[0].id, 2)
        assert.equal(scores.hybrid[0].id, 2)
        const file = join(root, 'catalog.vvai')
        assert.equal(await index.saveIndex(file), 80 + rows.length * 1568)
        const data = await readFile(file)
        const restored = new SemanticSearch(cold)
        await restored.importIndex(Buffer.concat([Buffer.alloc(1), data]).subarray(1), rows, options)
        assert.deepEqual(restored.indexStats, { encoded: 0, reused: rows.length })
        assert.equal((await restored.search('package', { mode: 'keyword' }))[0].id, 1)
        assert.equal(cold.ready, false)
        await assert.rejects(new SemanticSearch(wrong).importIndex(data, rows, { ...options, allowUpdates: true }), InvalidIndexError)
        assert.equal(wrong.ready, false)

        const core = new CoreSearch(encoder)
        await core.importIndex(data, rows, options)
        assert.deepEqual(await core.compare(query), scores)
        const edited = [rows[1], { id: 3, title: 'Payment methods' }]
        await index.importIndex(await core.exportIndex(), edited, { ...options, allowUpdates: true })
        assert.deepEqual(index.indexStats, { encoded: 1, reused: 1 })
        await index.update({ remove: [3], upsert: [rows[0]] })
        assert.deepEqual(index.indexStats, { encoded: 1, reused: 1 })
        assert.equal((await index.search(query, { mode: 'semantic', topK: 1 }))[0].id, 2)
        await comparePassages(model, encoder)
        console.log(`PASS: ${model} CPU vectors, abort, queue saturation, cross-entry VVAI and incremental search`)
    }
    finally {
        await Promise.all([encoder.terminate(), cold.terminate(), wrong.terminate()])
        await rm(root, { force: true, recursive: true })
    }
}

await run(english)
await run(multilingual)
