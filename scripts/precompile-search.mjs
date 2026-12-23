import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { SemanticSearch } from '@volverjs/ai/node'
import { searchEncoder } from './searchEncoder.mjs'
import { searchPaths } from './searchPaths.mjs'

const { values } = parseArgs({
    options: {
        mirror: { type: 'string' },
        model: { type: 'string' },
        input: { type: 'string' },
        output: { type: 'string' },
        previous: { type: 'string' },
        id: { type: 'string' },
        field: { type: 'string', multiple: true },
    },
})
const { model, id, field: fields } = values
if (!values.mirror || !values.input || !values.output || !id || !fields?.length) {
    throw new Error('Usage: pnpm precompile:search --mirror <directory> --input <records.json> --output <index.vvai> --id <key> --field <field> [--field <field>] [--model <id>] [--previous <index.vvai>]')
}
const { input, output, previous, mirror } = await searchPaths(values)
const parseCatalog = (json) => {
    try {
        return JSON.parse(json)
    }
    catch {
        // Node's SyntaxError can include the source line and private record values.
        throw new SyntaxError('Invalid catalog JSON')
    }
}
const items = parseCatalog(await readFile(input, 'utf8'))
if (!Array.isArray(items)) {
    throw new TypeError('Expected a JSON array of records')
}
const source = searchEncoder(mirror, model)
const index = new SemanticSearch(source)
try {
    const start = performance.now()
    if (previous) {
        await index.importIndex(await readFile(previous), items, { id, fields, allowUpdates: true })
    }
    else {
        await index.index(items, { id, fields })
    }
    const bytes = await index.saveIndex(output)
    console.log(JSON.stringify({ records: index.size, ...index.indexStats, bytes, elapsedMs: performance.now() - start }))
}
finally {
    await source.terminate()
}
