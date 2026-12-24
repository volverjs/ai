import type { PageCommand } from '../documents/stream.js'
import { realpath } from 'node:fs/promises'
import process from 'node:process'
import { pdfAsset } from '../documents/asset.js'
import { createParser } from '../documents/engine.js'
import { localOcr, readAsset } from './localAssets.js'

const parse = createParser(async root => new Uint8Array(await readAsset(await realpath(root!), pdfAsset)).buffer, (language, root) => localOcr(root!, language))

process.on('disconnect', () => process.exit())
process.on('message', async (message: PageCommand) => {
    process.send?.(await parse(message))
})
