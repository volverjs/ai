// @vitest-environment node
import { copyFile, link, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { pdfAsset } from '../src/documents/asset'
import { clipInfo, clipModel, models } from '../src/models'
import * as assets from '../src/node/assets'
import { provision, verifyInstalled } from '../src/node/provision'

vi.mock('node:fs/promises', async (importOriginal) => {
    const fs = await importOriginal<typeof import('node:fs/promises')>()
    return { ...fs, link: vi.fn(fs.link) }
})

const runtime = 'node_modules/@embedpdf/pdfium/dist/pdfium.wasm'
const fetchAsset = vi.fn()
let root: string
beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'provision '))
    vi.stubGlobal('fetch', fetchAsset.mockReset())
})
afterEach(async () => {
    vi.mocked(link).mockReset()
    vi.unstubAllGlobals()
    await rm(root, { force: true, recursive: true })
})

it('verifies offline and never replaces an existing file, even on corruption', async () => {
    const path = join(root, pdfAsset.file)
    await copyFile(runtime, path)
    await provision('verify', 'pdfium', root)
    await provision('install', 'pdfium', root)
    const data = await readFile(path)
    data[8] ^= 1
    await writeFile(path, data)
    await expect(provision('install', 'pdfium', root)).rejects.toThrow('digest')
    expect((await readFile(path)).equals(data)).toBe(true)
    expect(fetchAsset).not.toHaveBeenCalled()
})

it('discovers pinned installations offline and reports partial OCR installations', async () => {
    await expect(verifyInstalled(root)).rejects.toThrow('Missing')
    await copyFile(runtime, join(root, pdfAsset.file))
    expect(await verifyInstalled(root)).toEqual(['pdfium'])
    await mkdir(join(root, 'ocr'))
    await expect(verifyInstalled(root)).rejects.toThrow('Missing')
    expect(fetchAsset).not.toHaveBeenCalled()
})

it('routes both optional CLIP towers to the pinned repository and fails closed on partial metadata', async () => {
    const model = 'Xenova/clip-vit-base-patch32'
    const path = `${model}/resolve/${models[model].revision}`
    fetchAsset.mockImplementation(() => new Response('invalid'))
    for (const id of ['clip-vision', 'clip-text']) {
        await expect(provision('install', id, root)).rejects.toThrow('digest')
        expect(fetchAsset.mock.lastCall?.[0].href).toBe(`https://huggingface.co/${path}/config.json`)
    }
    await copyFile(runtime, join(root, pdfAsset.file))
    await expect(verifyInstalled(root)).rejects.toThrow('Missing local CLIP')
    await writeFile(join(root, path, 'config.json'), '{}')
    await expect(provision('install', 'clip-text', root)).rejects.toThrow('config.json')
    expect(fetchAsset).toHaveBeenCalledTimes(2)
})

it.each(['tokenizer.json', 'tokenizer_config.json'])('does not overlook a partial CLIP text install with %s beside a verified vision model', async (file) => {
    const folder = join(root, clipModel, 'resolve', models[clipModel].revision)
    await mkdir(join(folder, 'onnx'), { recursive: true })
    await writeFile(join(folder, 'onnx/vision_model_quantized.onnx'), '')
    const check = vi.spyOn(assets, 'verifiedDirectory').mockImplementation(async (_, id) => {
        if (id !== 'clip-vision') {
            throw new Error('Missing text weights')
        }
        return folder
    })
    try {
        expect(await verifyInstalled(root)).toEqual(['clip-vision'])
        await writeFile(join(folder, file), '')
        await expect(verifyInstalled(root)).rejects.toThrow()
        await provision('verify', 'clip-vision', root)
        expect(fetchAsset).not.toHaveBeenCalled()
    }
    finally {
        check.mockRestore()
    }
})

it('detects missing hard link support before transferring an asset', async () => {
    vi.mocked(link).mockRejectedValueOnce(new Error('No hard links'))
    fetchAsset.mockImplementation(() => new Response('unwanted download'))
    await expect(provision('install', 'pdfium', root)).rejects.toThrow('No hard links')
    expect(fetchAsset).not.toHaveBeenCalled()
    expect(await readdir(root)).toEqual([])
})

it('checks existing metadata before fetching missing weights or configuration', async () => {
    const model = 'Xenova/modnet'
    const folder = join(root, model, 'resolve', models[model].revision)
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'preprocessor_config.json'), '{}')
    fetchAsset.mockImplementation(() => new Response('unwanted download'))
    await expect(provision('install', model, root)).rejects.toThrow('preprocessor_config.json')
    expect(fetchAsset).not.toHaveBeenCalled()
})

it('discards the partial download on caller cancellation', async () => {
    const controller = new AbortController()
    fetchAsset.mockImplementationOnce((_, { signal }) => {
        controller.abort()
        signal.throwIfAborted()
        return new Response('unexpected')
    })
    await expect(provision('install', 'pdfium', root, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(await readdir(root)).toEqual([])
})

it('verifies the winner of concurrent installs and leaves only a private complete binary', async () => {
    const binary = await readFile(runtime)
    fetchAsset.mockImplementation(() => new Response(new Uint8Array(binary)))
    await Promise.all([provision('install', 'pdfium', root), provision('install', 'pdfium', root)])
    expect(fetchAsset.mock.calls[0][0].href).toBe(pdfAsset.url)
    expect(await readdir(root)).toEqual([pdfAsset.file])
    expect((await stat(join(root, pdfAsset.file))).mode & 0o777).toBe(0o600)
    await provision('verify', 'pdfium', root)
})

it('rejects unknown IDs, linked subdirectories and missing files without fetching', async () => {
    await expect(provision('install', undefined as never, root)).rejects.toThrow('Unknown model')
    for (const id of ['__proto__', 'Xenova/nllb-200-distilled-600M', '../model', 'https://example.org']) {
        await expect(provision('install', id, root)).rejects.toThrow('Unknown model')
    }
    await expect(provision('verify', 'ocr-it', root)).rejects.toThrow()
    await mkdir(join(root, 'other'))
    await symlink(join(root, 'other'), join(root, 'ocr'), 'junction')
    await expect(provision('install', 'ocr-it', root)).rejects.toThrow('subdirectory')
    expect(fetchAsset).not.toHaveBeenCalled()
})

it('rejects a linked model root even with trailing separators or a dot', async () => {
    const target = join(root, 'target')
    const link = join(root, 'link')
    await mkdir(target)
    await copyFile(runtime, join(target, pdfAsset.file))
    await symlink(target, link, 'junction')
    for (const path of [link, `${link}/`, `${link}/.`]) {
        await expect(provision('install', 'pdfium', path)).rejects.toThrow('Invalid model root')
        await expect(provision('verify', 'pdfium', path)).rejects.toThrow('Invalid model root')
        await expect(verifyInstalled(path)).rejects.toThrow('Invalid model root')
        await expect(assets.verifiedDirectory(path, 'clip-vision', clipInfo('clip-vision'))).rejects.toThrow('Invalid model root')
    }
    expect(fetchAsset).not.toHaveBeenCalled()
})

it('discards partial, oversized and invalid responses and refuses redirects to other origins', async () => {
    fetchAsset.mockResolvedValueOnce(new Response('wrong'))
        .mockResolvedValueOnce(new Response(new Uint8Array(pdfAsset.bytes + 1)))
        .mockResolvedValueOnce(Response.redirect('https://example.org'))
        .mockRejectedValueOnce(new Error('interrupted'))
    for (const error of ['digest', 'size', 'Untrusted', 'interrupted']) {
        await expect(provision('install', 'pdfium', root)).rejects.toThrow(error)
        expect(await readdir(root)).toEqual([])
    }
    expect(fetchAsset).toHaveBeenCalledTimes(4)
})
