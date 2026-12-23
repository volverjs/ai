import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { embeddingIdentity, models, SemanticSearch } from '@volverjs/ai'
import { multilingual, searchEncoder } from '../scripts/searchEncoder.mjs'
import { searchPaths } from '../scripts/searchPaths.mjs'

const cli = fileURLToPath(new URL('../scripts/precompile-search.mjs', import.meta.url))
const paths = { mirror: './models', input: './data/products.json', output: './data/next.vvai', previous: './data/first.vvai' }
const run = args => spawnSync(process.execPath, [cli, '--id', 'id', '--field', 'title', ...Object.entries(args).flatMap(([key, value]) => [`--${key}`, value])], { encoding: 'utf8' })
const root = await realpath(await mkdtemp(join(tmpdir(), 'search-cli-')))
const initial = process.cwd()

const checkPaths = async () => {
    await symlink(root, 'outside', 'junction')
    await writeFile(join(root, 'outside.json'), '[]')
    await writeFile(join(root, 'outside.vvai'), 'no data')
    for (const [option, file] of Object.entries({ input: 'outside.json', output: 'new.vvai', previous: 'outside.vvai', mirror: 'build' })) {
        for (const value of [`../${file}`, `..\\${file}`, join(root, file), `C:\\data\\${file}`, `outside/${file}`, `.hidden/${file}`]) {
            await assert.rejects(searchPaths({ ...paths, [option]: value }), new RegExp(`Invalid --${option}`))
        }
    }
    await assert.rejects(searchPaths({ ...paths, input: 'data/products.json/..' }), /Invalid --input/)
    await assert.rejects(searchPaths({ ...paths, previous: paths.input }), /Invalid --previous/)
    await assert.rejects(searchPaths({ ...paths, output: 'data/result.js' }), /Invalid --output/)
    await mkdir('data/folder.json')
    await assert.rejects(searchPaths({ ...paths, input: 'data/folder.json' }), /Invalid --input/)
    const result = run({ ...paths, input: '../outside.json' })
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /Invalid --input/)
    await assert.rejects(stat(paths.output), { code: 'ENOENT' })
    const model = join(paths.mirror, multilingual, 'resolve', models[multilingual].revision)
    await mkdir(model, { recursive: true })
    await symlink(root, join(model, 'onnx'), 'junction')
    const source = searchEncoder(paths.mirror)
    try {
        await assert.rejects(source.init(), /Cannot load the local model/)
    }
    finally {
        await source.terminate()
    }
}

const checkReuse = async () => {
    const sentinel = 'PRIVATE_CATALOG_ENTRY'
    await writeFile(paths.input, `[{"id":1,"title":"${sentinel}"},invalid]`)
    const malformed = run({ mirror: paths.mirror, input: paths.input, output: paths.output })
    assert.notEqual(malformed.status, 0)
    assert.match(malformed.stderr, /Invalid catalog JSON/)
    assert(!malformed.stdout.includes(sentinel) && !malformed.stderr.includes(sentinel))
    await assert.rejects(stat(paths.output), { code: 'ENOENT' })
    const oversized = 'é'.repeat(8193)
    await writeFile(paths.input, JSON.stringify([{ id: 1, title: oversized }]))
    const invalid = run({ mirror: paths.mirror, input: paths.input, output: paths.output })
    assert.notEqual(invalid.status, 0)
    assert.match(invalid.stderr, /16384 UTF-8 bytes/)
    assert(!invalid.stderr.includes(oversized))
    await assert.rejects(stat(paths.output), { code: 'ENOENT' })
    const records = [{ id: '1', title: 'Lamp' }]
    const index = new SemanticSearch({
        indexIdentity: embeddingIdentity(multilingual),
        embed: async () => ({ output: [new Float32Array(models[multilingual].dimensions).fill(1)] }),
    })
    await index.index(records, { id: 'id', fields: ['title'] })
    const bytes = Buffer.from(await index.exportIndex())
    await writeFile(paths.input, JSON.stringify(records))
    await writeFile(paths.previous, bytes)
    const result = run(paths)
    assert.equal(result.status, 0, result.stderr)
    assert.equal(JSON.parse(result.stdout).encoded, 0)
    assert.deepEqual(await readFile(paths.output), bytes)
    if (process.platform !== 'win32') {
        assert.equal((await stat(paths.output)).mode & 0o077, 0)
        await symlink(join(root, 'outside.json'), 'linked.json')
        assert.match(run({ ...paths, input: 'linked.json' }).stderr, /Invalid --input/)
        await symlink(join(root, 'unused.vvai'), 'link.vvai')
        assert.match(run({ ...paths, output: 'link.vvai' }).stderr, /EEXIST/)
        await assert.rejects(stat(join(root, 'unused.vvai')), { code: 'ENOENT' })
    }
    await writeFile(paths.output, 'keep')
    assert.match(run(paths).stderr, /EEXIST/)
    assert.equal(await readFile(paths.output, 'utf8'), 'keep')
}

try {
    await mkdir(join(root, 'build', 'data'), { recursive: true })
    process.chdir(join(root, 'build'))
    await mkdir(paths.mirror)
    await writeFile(paths.input, '[]')
    await writeFile(paths.previous, '')
    await checkPaths()
    await checkReuse()
    console.log('PASS: offline CLI path boundaries, private exclusive writes and incremental reuse')
}
finally {
    process.chdir(initial)
    await rm(root, { force: true, recursive: true })
}
