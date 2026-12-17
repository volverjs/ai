import { execFileSync } from 'node:child_process'
import { cpus } from 'node:os'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { models, SemanticSearch } from '@volverjs/ai'
import catalog from '../docs/assets/search-catalog.json' with { type: 'json' }
import support from '../docs/assets/search-sample.json' with { type: 'json' }
import { multilingual, searchEncoder } from '../scripts/searchEncoder.mjs'
import { benchmark, corpus } from './searchBenchmark.mjs'

const [mirror, size] = process.argv.slice(2)
if (!mirror) {
    throw new Error('Pass the local model mirror as the first argument. See test/SEMANTIC_SEARCH.md.')
}
const run = async (count) => {
    if (![100, 1000, 10000].includes(count)) {
        throw new RangeError('Choose 100, 1000 or 10000 records')
    }
    const data = corpus(support, catalog, count)
    const source = searchEncoder(mirror)
    const loadMs = await source.init()
    try {
        const index = new SemanticSearch(source)
        const report = await benchmark(index, data)
        const revision = models[multilingual].revision
        console.log(JSON.stringify({ engine: 'onnxruntime-node', node: process.version, cpu: cpus()[0].model, revision, loadMs, peakRssKiB: process.resourceUsage().maxRSS, ...report }))
    }
    finally {
        await source.dispose()
    }
}

if (size) {
    await run(Number(size))
}
else {
    // Separate processes give each size its own high-water RSS measurement.
    for (const count of [100, 1000, 10000]) {
        execFileSync(process.execPath, [fileURLToPath(import.meta.url), mirror, String(count)], { stdio: 'inherit' })
    }
}
