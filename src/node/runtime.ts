import type { ChildProcess } from 'node:child_process'
import type { Command, Inference, Model, Ready, Reply } from './protocol.js'
import { fork } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { addAbortListener } from 'node:events'
import { join, resolve } from 'node:path'
import process from 'node:process'

export type RuntimeOptions = {
    modelPath?: string
    device?: 'cpu'
    maxPending?: number
    timeoutMs?: number
}

type Response = Extract<Reply, { status: 'result' }>
type Job = {
    request: Inference
    bytes: number
    resolve: (result: Response) => void
    reject: (error: unknown) => void
    detach: () => void
}

const workerFile = join(import.meta.dirname, 'worker.js')
const maxBytes = 64 * 1024 * 1024

export abstract class ModelRuntime {
    readonly #options: Required<RuntimeOptions> & { model: Model }
    readonly #lifetime = new AbortController()
    readonly #waiters = new Set<(error?: Error) => void>()
    readonly #jobs = new Map<string, Job>()
    #child?: ChildProcess
    #closing = false
    #exit = Promise.resolve()
    #timer?: ReturnType<typeof setTimeout>
    #ready = false
    #active?: string
    #bytes = 0

    protected constructor(model: Model, { modelPath = './models', device = 'cpu', maxPending = 4, timeoutMs = 120000 }: RuntimeOptions) {
        if (device !== 'cpu') {
            throw new RangeError('Only CPU inference is supported in Node')
        }
        if (typeof modelPath !== 'string' || !modelPath.trim() || modelPath.includes('\0') || /^\w+:\/\//u.test(modelPath)) {
            throw new TypeError('Provide a trusted local model directory')
        }
        if (!Number.isInteger(maxPending) || maxPending < 1 || maxPending > 16) {
            throw new RangeError('maxPending must be an integer from 1 to 16')
        }
        if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) {
            throw new RangeError('Invalid worker timeout in milliseconds')
        }
        this.#options = { model, modelPath: resolve(modelPath), device, maxPending, timeoutMs }
    }

    get ready() { return this.#ready }
    get terminated() { return this.#lifetime.signal.aborted }

    async init({ signal }: { signal?: AbortSignal } = {}): Promise<Ready> {
        signal?.throwIfAborted()
        this.#lifetime.signal.throwIfAborted()
        if (!this.ready) {
            await new Promise<void>((resolve, reject) => {
                let listener: ReturnType<typeof addAbortListener> | undefined
                const finish = (error?: Error) => {
                    this.#waiters.delete(finish)
                    listener?.[Symbol.dispose]()
                    if (error) {
                        reject(error)
                    }
                    else {
                        resolve()
                    }
                }
                // The caller's abort reason can be any value. Re-throw it via throwIfAborted after the wait.
                listener = signal && addAbortListener(signal, () => finish())
                this.#waiters.add(finish)
                this.#start()
            })
        }
        signal?.throwIfAborted()
        this.#lifetime.signal.throwIfAborted()
        return { status: 'ready' }
    }

    protected get lifetime() { return this.#lifetime.signal }

    protected checkCapacity(bytes: number, reserved = 0) {
        if (this.#jobs.size + reserved >= this.#options.maxPending || this.#bytes + bytes > maxBytes) {
            throw Object.assign(new Error('Inference queue is full'), { code: 'ERR_AI_BUSY' })
        }
    }

    protected submit(bytes: number, signal: AbortSignal | undefined, prepare: (key: string) => Inference) {
        signal?.throwIfAborted()
        this.lifetime.throwIfAborted()
        this.checkCapacity(bytes)
        const key = randomUUID()
        const request = prepare(key)
        return new Promise<Response>((resolve, reject) => {
            const abort = () => {
                reject(signal?.reason)
                if (this.#active === key) {
                    // A native call can still be running. Do not admit another job into its slot.
                    this.#send({ action: 'cancel', key })
                }
                else {
                    this.#remove(key)
                }
            }
            // An earlier listener on a caller-owned signal may stop normal event propagation.
            const listener = signal && addAbortListener(signal, abort)
            const detach = () => listener?.[Symbol.dispose]()
            this.#bytes += bytes
            this.#jobs.set(key, { request, bytes, resolve, reject, detach })
            this.#start()
            this.#pump()
        })
    }

    terminate(): Promise<void> {
        if (!this.terminated) {
            const error = new DOMException('Inference runtime terminated', 'InvalidStateError')
            this.#lifetime.abort(error)
            this.#stop(error)
        }
        return this.#exit
    }

    #start() {
        if (this.#child || this.#closing || this.terminated) {
            return
        }
        try {
            const child = fork(workerFile, [], {
                // ONNX Runtime's POSIX provider reads this once during native initialization.
                env: { ...process.env, ORT_DISABLE_TELEMETRY: '1' },
                execArgv: [],
                serialization: 'advanced',
                stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
            })
            this.#child = child
            this.#exit = new Promise<void>(resolve => child.once('close', () => resolve()))
            const fail = () => {
                if (this.#child === child) {
                    this.#stop(new Error('Inference process stopped unexpectedly'))
                }
            }
            child.on('error', fail).once('exit', fail).once('disconnect', fail)
            child.on('message', (reply: Reply) => {
                if (this.#child === child) {
                    this.#receive(reply)
                }
            })
            // The request deadline keeps active work alive. An idle model must not pin a CLI process.
            child.unref()
            child.channel?.unref()
            const { model, modelPath } = this.#options
            this.#send({ action: 'init', model, modelPath })
        }
        catch (error) {
            this.#stop(error)
        }
    }

    #send(command: Command) {
        const child = this.#child!
        if (command.action !== 'cancel') {
            this.#timer = setTimeout(() => this.#stop(new DOMException('Inference timed out', 'TimeoutError')), this.#options.timeoutMs)
        }
        try {
            child.send(command, (error) => {
                if (error && child === this.#child) {
                    this.#stop(error)
                }
            })
        }
        catch (error) {
            this.#stop(error)
        }
    }

    #pump() {
        if (!this.ready || this.#active) {
            return
        }
        const job = this.#jobs.values().next().value
        if (job) {
            this.#active = job.request.key
            this.#send(job.request)
        }
    }

    #remove(key: string) {
        const job = this.#jobs.get(key)!
        this.#jobs.delete(key)
        this.#bytes -= job.bytes
        job.detach()
        return job
    }

    #receive(reply: Reply) {
        if (reply.status === 'ready') {
            clearTimeout(this.#timer)
            this.#ready = true
            for (const finish of this.#waiters) {
                finish()
            }
        }
        else if (reply.status === 'error' && !reply.key) {
            this.#stop(new Error(reply.message))
            return
        }
        else if (reply.key && reply.key === this.#active) {
            clearTimeout(this.#timer)
            const job = this.#remove(reply.key)
            this.#active = undefined
            if (reply.status === 'error') {
                const error = new Error(reply.message)
                job.reject(reply.code ? Object.assign(error, { code: reply.code }) : error)
            }
            else {
                job.resolve(reply)
            }
        }
        this.#pump()
    }

    #stop(reason: unknown) {
        const error = reason instanceof Error ? reason : new Error('Inference process failed', { cause: reason })
        clearTimeout(this.#timer)
        const child = this.#child
        this.#child = undefined
        this.#ready = false
        for (const finish of this.#waiters) {
            finish(error)
        }
        for (const key of this.#jobs.keys()) {
            const unsent = this.#active && key !== this.#active && !this.terminated
            this.#remove(key).reject(unsent
                ? Object.assign(new Error('Process stopped before this request started'), { code: 'ERR_AI_NOT_STARTED' })
                : error)
        }
        this.#active = undefined
        if (!child) {
            return
        }
        // A retry can arrive after kill() but before the native process has released memory.
        this.#closing = true
        void this.#exit.then(() => {
            this.#closing = false
            if (this.#jobs.size || this.#waiters.size) {
                this.#start()
            }
        })
        if (child.exitCode == null && child.signalCode == null) {
            child.ref()
            child.kill('SIGKILL')
        }
    }
}
