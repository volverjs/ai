import type { NodeModel } from './assets.js'
import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { link, lstat, mkdir, open, realpath, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pdfAsset } from '../documents/asset.js'
import { clipInfo, clipModel, models } from '../models.js'
import { ocrAssets } from '../ocrAssets.js'
import { assetLimit, manifests, verifiedDirectory, verifiedRoot, verifyFile } from './assets.js'

type FileSpec = { path: string, url: string, digest: string, limit: number }
const ids = Object.keys(manifests) as NodeModel[]
export const targets = ['pdfium', 'ocr-it', 'ocr-en', ...ids]
const fixed = (asset: typeof pdfAsset | typeof ocrAssets[keyof typeof ocrAssets], prefix = ''): FileSpec => ({
    path: prefix + asset.file,
    url: asset.url,
    digest: Buffer.from(asset.integrity.slice(7), 'base64').toString('hex'),
    limit: asset.bytes,
})

const plan = (target: string) => {
    if (target === 'pdfium') {
        return { files: [fixed(pdfAsset)] }
    }
    if (target === 'ocr-it' || target === 'ocr-en') {
        const dictionary = target === 'ocr-it' ? ocrAssets.it : ocrAssets.en
        return { files: [fixed(ocrAssets.core, 'ocr/'), fixed(dictionary, 'ocr/')] }
    }
    const id = ids.find(id => id === target || id.split('/').at(-1) === target)
    if (!id) {
        throw new RangeError('Unknown model')
    }
    const model = id === 'clip-vision' || id === 'clip-text' ? clipInfo(id) : models[id]
    const repository = 'repository' in model ? model.repository : id
    const files = Object.entries(manifests[id]).map(([name, digest]) => {
        const path = `${repository}/resolve/${model.revision}/${name}`
        return { path, digest, url: `https://huggingface.co/${path}`, limit: assetLimit(name, model.weightsBytes) }
    })
    return { files, id, model }
}

const directory = async (parent: string, name: string) => {
    const path = join(parent, name)
    try {
        await mkdir(path, { mode: 0o700 })
    }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
            throw error
        }
    }
    if (!(await lstat(path)).isDirectory() || await realpath(path) !== path) {
        throw new Error('Invalid model subdirectory')
    }
    return path
}

const download = async (url: URL, signal: AbortSignal) => {
    for (let hop = 0; hop < 6; hop++) {
        if (url.protocol !== 'https:' || url.username || url.password || url.port
            || !/^(?:cdn\.jsdelivr\.net|(?:[\w-]+\.)*(?:huggingface\.co|hf\.co))$/u.test(url.hostname)) {
            throw new Error('Untrusted asset location')
        }
        const response = await fetch(url, { signal, redirect: 'manual', credentials: 'omit', headers: { 'User-Agent': 'model-installer' } })
        if (response.status === 200 && response.body) {
            return response.body
        }
        await response.body?.cancel()
        const location = response.headers.get('location')
        if (!location || ![301, 302, 303, 307, 308].includes(response.status)) {
            throw new Error('Cannot fetch asset')
        }
        url = new URL(location, url)
    }
    throw new Error('Too many redirects')
}

const exists = async (path: string) => {
    try {
        await lstat(path)
        return true
    }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            return false
        }
        throw error
    }
}

const install = async (root: string, file: FileSpec, signal?: AbortSignal) => {
    const parts = file.path.split('/')
    const name = parts.pop()!
    let folder = root
    for (const part of parts) {
        folder = await directory(folder, part)
    }
    const path = join(folder, name)
    if (await exists(path)) {
        return
    }
    const stage = `.${randomUUID()}.tmp`
    const temp = join(folder, stage)
    const handle = await open(temp, 'wx', 0o600)
    const controller = new AbortController()
    const idle = setTimeout(() => controller.abort(), 90000)
    try {
        try {
            // Probe the same filesystem before transferring a potentially large model.
            const probe = `${temp}.link`
            await link(temp, probe)
            await unlink(probe)
            const active = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
            active.throwIfAborted()
            let remaining = file.limit
            const body = await download(new URL(file.url), active)
            for await (const chunk of body) {
                active.throwIfAborted()
                idle.refresh()
                remaining -= chunk.byteLength
                if (remaining < 0) {
                    throw new Error('Unexpected asset size')
                }
                await handle.writeFile(chunk)
            }
            await handle.sync()
        }
        finally {
            clearTimeout(idle)
            await handle.close()
        }
        await verifyFile(folder, stage, file.digest, file.limit)
        signal?.throwIfAborted()
        try {
            await link(temp, path)
        }
        catch (error) {
            // A concurrent installer may have published the same file. Verify the winner below.
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
                throw error
            }
        }
    }
    finally {
        await unlink(temp)
    }
}

const modelRoot = async (modelPath: string, create: boolean) => {
    if (!modelPath.trim() || /^\w+:\/\//u.test(modelPath)) {
        throw new TypeError('Expected a local model directory')
    }
    const path = resolve(modelPath)
    if (create) {
        await mkdir(path, { recursive: true, mode: 0o700 })
    }
    return verifiedRoot(path)
}

const installMissing = async (root: string, files: FileSpec[], signal?: AbortSignal) => {
    const missing: FileSpec[] = []
    const present: FileSpec[] = []
    for (const file of files) {
        const group = await exists(join(root, file.path)) ? present : missing
        group.push(file)
    }
    if (!missing.length) {
        return
    }
    for (const file of present) {
        signal?.throwIfAborted()
        await verifyFile(root, file.path, file.digest, file.limit)
    }
    for (const file of missing) {
        signal?.throwIfAborted()
        await install(root, file, signal)
    }
}

export const provision = async (action: 'verify' | 'install', target: string, modelPath: string, signal?: AbortSignal) => {
    const { files, id, model } = plan(target)
    const root = await modelRoot(modelPath, action === 'install')
    if (action === 'install') {
        await installMissing(root, files, signal)
    }
    if (id) {
        await verifiedDirectory(root, id, model)
        return
    }
    for (const file of files) {
        await verifyFile(root, file.path, file.digest, file.limit)
    }
}

const hasInstallation = async (root: string, { id, files }: ReturnType<typeof plan>) => {
    if (id !== 'clip-vision' && id !== 'clip-text') {
        return exists(join(root, id ?? files.at(-1)!.path))
    }
    // Only config.json is shared. A tokenizer alone indicates an interrupted text install.
    for (const { path } of files) {
        if (!path.endsWith('/config.json') && await exists(join(root, path))) {
            return true
        }
    }
    return false
}

export const verifyInstalled = async (modelPath: string) => {
    const root = await modelRoot(modelPath, false)
    const installed: string[] = []
    for (const target of targets) {
        if (await hasInstallation(root, plan(target))) {
            await provision('verify', target, root)
            installed.push(target)
        }
    }
    if (await exists(join(root, clipModel)) && !installed.some(target => target.startsWith('clip-'))) {
        throw new Error('Missing local CLIP weights')
    }
    if (!installed.length || (await exists(join(root, 'ocr')) && !installed.some(target => target.startsWith('ocr-')))) {
        throw new Error('Missing local assets')
    }
    return installed
}
