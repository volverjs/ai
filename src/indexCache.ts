const databaseName = '@volverjs/ai:semantic-search'
const collection = 'snapshots'

const open = () => new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(collection)
    request.onerror = () => reject(new Error('Cannot open the local search cache', { cause: request.error }))
    request.onblocked = () => {
        request.onsuccess = () => request.result.close()
        reject(new Error('Cannot open the local search cache'))
    }
    request.onsuccess = () => resolve(request.result)
})

const transact = async <T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>, signal?: AbortSignal) => {
    signal?.throwIfAborted()
    const db = await open()
    try {
        signal?.throwIfAborted()
        return await new Promise<T>((resolve, reject) => {
            const tx = db.transaction(collection, mode)
            const request = operation(tx.objectStore(collection))
            const abort = () => {
                // A transaction may already have committed before its complete event runs.
                try {
                    tx.abort()
                }
                catch (error) {
                    if (!(error instanceof DOMException && error.name === 'InvalidStateError')) {
                        reject(error)
                    }
                }
            }
            signal?.addEventListener('abort', abort)
            tx.onabort = () => {
                signal?.removeEventListener('abort', abort)
                reject(signal?.reason ?? tx.error ?? new Error('Search cache transaction aborted'))
            }
            tx.oncomplete = () => {
                signal?.removeEventListener('abort', abort)
                resolve(request.result)
            }
        })
    }
    finally {
        db.close()
    }
}

/** The snapshot has no plaintext IDs or records, but its vectors and hashes are sensitive. */
export class IndexCache {
    constructor(private readonly key: string, identity: string) {
        if (!key.trim() || !identity.trim()) {
            throw new TypeError('Persistent search needs a cache key and an embedding identity')
        }
    }

    async read(signal: AbortSignal) {
        const record = await transact<unknown>('readonly', store => store.get(this.key), signal)
        return record instanceof ArrayBuffer ? record : undefined
    }

    async write(snapshot: ArrayBuffer, signal: AbortSignal) {
        await transact('readwrite', store => store.put(snapshot, this.key), signal)
    }

    async delete() {
        await transact('readwrite', store => store.delete(this.key))
    }
}
