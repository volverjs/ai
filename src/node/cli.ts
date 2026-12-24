#!/usr/bin/env node
import process from 'node:process'
import { parseArgs } from 'node:util'
import { provision, targets, verifyInstalled } from './provision.js'

const usage = `Usage: volver-ai models install <id> [--model-path ./models]\n       volver-ai models verify [id] [--model-path ./models]\n${targets.join('\n')}\n`
const main = async () => {
    const { positionals, values } = parseArgs({ allowPositionals: true, options: {
        'model-path': { type: 'string', default: './models' },
        'help': { type: 'boolean', short: 'h' },
    } })
    if (values.help) {
        process.stdout.write(usage)
        return
    }
    const [group, action, id] = positionals
    if (group === 'models' && action === 'verify' && positionals.length === 2) {
        const installed = await verifyInstalled(values['model-path'])
        process.stdout.write(`Verified ${installed.join(', ')}\n`)
        return
    }
    if (positionals.length !== 3 || group !== 'models' || (action !== 'install' && action !== 'verify')) {
        throw new Error('Invalid arguments')
    }
    const controller = new AbortController()
    const interrupt = () => controller.abort()
    if (action === 'install') {
        process.once('SIGINT', interrupt)
        process.once('SIGTERM', interrupt)
    }
    try {
        await provision(action, id, values['model-path'], controller.signal)
        controller.signal.throwIfAborted()
        process.stdout.write(`Verified ${id}\n`)
    }
    finally {
        process.off('SIGINT', interrupt)
        process.off('SIGTERM', interrupt)
    }
}

try {
    await main()
}
catch {
    process.stderr.write(`Model command failed. Check the ID, permissions and asset integrity. Existing files are never replaced.\n${usage}`)
    process.exitCode = 1
}
