import { lstat, realpath } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import process from 'node:process'

const invalid = option => new TypeError(`Invalid --${option}: use a relative path inside the build directory without symbolic links`)

const localPath = async (root, option, value, extension) => {
    const parts = value.split(/[/\\]/u)
    if (parts[0] === '.') {
        parts.shift()
    }
    if (!parts.length || parts.some(part => !/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*$/u.test(part) || /[. ]$/u.test(part))) {
        throw invalid(option)
    }
    const path = resolve(root, ...parts)
    if (extension && extname(path) !== extension) {
        throw invalid(option)
    }
    // The destination may not exist yet. Its leaf is created exclusively by writeFile('wx').
    const existing = option === 'output' ? dirname(path) : path
    const canonical = await realpath(existing)
    const local = relative(root, canonical)
    if (canonical !== existing || isAbsolute(local) || local === '..' || local.startsWith(`..${sep}`)) {
        throw invalid(option)
    }
    const info = await lstat(canonical)
    if (option === 'output' || option === 'mirror') {
        if (!info.isDirectory()) {
            throw invalid(option)
        }
        return option === 'output' ? join(canonical, basename(path)) : canonical
    }
    if (!info.isFile()) {
        throw invalid(option)
    }
    return canonical
}

export const searchPaths = async ({ input, output, previous, mirror }) => {
    const root = await realpath(process.cwd())
    return {
        input: await localPath(root, 'input', input, '.json'),
        output: await localPath(root, 'output', output, '.vvai'),
        previous: previous === undefined ? undefined : await localPath(root, 'previous', previous, '.vvai'),
        mirror: await localPath(root, 'mirror', mirror),
    }
}
