export const assetRoot = (base: string) => {
    const url = new URL(base, globalThis.location?.origin)
    if (!base.trim() || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || /[?#]/.test(url.href)) {
        throw new TypeError('Asset roots must be HTTP(S) directories without credentials, queries or fragments')
    }
    const href = url.href
    let end = href.length
    while (href[end - 1] === '/') {
        end--
    }
    return `${href.slice(0, end)}/`
}
