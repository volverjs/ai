import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readdir, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const images = {
    'Xenova/modnet': {
        'config.json': 'e144d8af9b1f09649785c77f592a76bbc69504ae02e43700663b2a9f00d9c8a2',
        'preprocessor_config.json': '07d83634b1fdd20142ca6e3fe55ab92b558f56d1b0f005ff3a7926f1c9e1165d',
        'onnx/model.onnx': '07c308cf0fc7e6e8b2065a12ed7fc07e1de8febb7dc7839d7b7f15dd66584df9',
    },
    'BritishWerewolf/U-2-Netp': {
        'config.json': '863f4c818e573a77b0bedea8ecacc6c449ec24e8c179e2f8b1f4067ba8d0dea6',
        'preprocessor_config.json': '5c3d708ff6895b1e1a21df70c3a4fceb82ddb595d3ffba7b3a15927d59f7479a',
        'onnx/model.onnx': '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8',
    },
}

const embeddings = {
    'Xenova/paraphrase-multilingual-MiniLM-L12-v2': {
        'config.json': '05b570bff786faa5c4604152aa16f19f77ed6dfc31e47dd0f3dd987078693ac7',
        'tokenizer_config.json': '3f5961b9ac86288cccdb97f32fb848d6187c78e1603958c53f3ea1f296b7d8a2',
        'tokenizer.json': 'b60b6b43406a48bf3638526314f3d232d97058bc93472ff2de930d43686fa441',
        'onnx/model_quantized.onnx': '66fc00f5f29afcaff34092e1bdd20008ca3918265a82fb9695a551e510cc4ebc',
    },
    'Xenova/all-MiniLM-L6-v2': {
        'config.json': '7135149f7cffa1a573466c6e4d8423ed73b62fd2332c575bf738a0d033f70df7',
        'tokenizer_config.json': '9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3',
        'tokenizer.json': 'da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0',
        'onnx/model_quantized.onnx': 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1',
    },
}

const translations = {
    'Xenova/opus-mt-it-en': {
        'config.json': '4b82a23b7a91b213a934db70d0a33712a739fdd7c5686b02d89642d7dcfc7ac4',
        'generation_config.json': 'bab9fcae043547da07e13c701f77cf55b6b1517d6f73848c5c4476e7255da512',
        'tokenizer_config.json': 'b0039f5c755ca180319fc4cd689398a62cd4a67042538158271f199437f0cccd',
        'tokenizer.json': 'c19e1dac8287ec5c5d47a0d81be5e0fd11755666b996c764ef4d13bb8117e3a2',
        'onnx/encoder_model_quantized.onnx': 'a025d2d85c90da23880116b67175e43e71921d8d2bf446b9f1eacdc86015aa4c',
        'onnx/decoder_model_merged_quantized.onnx': 'aebc2789cd2ef8062fbda020bac90b61e68458ba98a4c43cea63c1d2310ba2b8',
    },
    'Xenova/opus-mt-en-it': {
        'config.json': '1cf40ab3aa16e8b6ea7c9766981de1da705a161564c0d5ad187c1e62e5c8ee85',
        'generation_config.json': '15a4ad1f54640380c5119641a6a6247862bd32dc982b8170024d9d03eb3831a2',
        'tokenizer_config.json': '39ab5df0b1163bfa8a2728c37a3e81dc14a5ee910dcd33f49d46132f26bc4744',
        'tokenizer.json': 'fb93411d5198eb85753bbd68e9ac24ccb42071003214851b2f37c81f2ea50416',
        'onnx/encoder_model_quantized.onnx': 'b51c5110c7ba356ef01ee400d427afe162e657de1d7a2e9a40deedd811b49e6f',
        'onnx/decoder_model_merged_quantized.onnx': 'f9db146ed7665ea7d437dc4df564e3af5df923366de4d52aaf2c4b4e3e4ae4f1',
    },
}

const speech = {
    'Xenova/whisper-tiny': {
        'config.json': '2b2e4e519084e0ea028b19b153f95202735a971870d6844aa26e559edd292e94',
        'generation_config.json': '68ac791fcb4999461a313472125042934656240ba1cba7d1c2627fcbb19ac24c',
        'preprocessor_config.json': 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d',
        'tokenizer_config.json': '2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce',
        'tokenizer.json': '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566',
        'onnx/encoder_model_quantized.onnx': 'fd9d995b9dcb0520f0dbf6cf68651af639fc385f594d9d876e69ca2802dc438e',
        'onnx/decoder_model_merged_quantized.onnx': '6c0c125986b007d2e3734bec84c18bda0152071b90b87fadac6d7764499927a0',
    },
}

const clipConfig = '493ef57ff783e42d1530c91b53469b7fdf8db8a9c1408e86998fcb7899a4f495'
const visual = {
    'clip-vision': {
        'config.json': clipConfig,
        'onnx/vision_model_quantized.onnx': '583fd1110a514667812fee7d684952aaf82a99b959760c8d7dca7e0ab9839299',
    },
    'clip-text': {
        'config.json': clipConfig,
        'tokenizer.json': 'f7f3b7af117d467b58374797691a6438d3e6b9e9cef800dfd5dced7f697a90cd',
        'tokenizer_config.json': '60ba2912bc6344c94bc16bbdec27fa1209409167b6f2fdf3cfe9e65462ea3967',
        'onnx/text_model_quantized.onnx': '73baab855d406190da9faa498cfedf65f15cf309f4cc7385b7b032e6d08e5c3a',
    },
}

export const manifests = { ...images, ...embeddings, ...translations, ...speech, ...visual }
export type NodeModel = keyof typeof manifests
export type NodeTranscriptionModel = keyof typeof speech
export type NodeImageModel = keyof typeof images
export type NodeEmbeddingModel = keyof typeof embeddings
export type NodeTranslationModel = keyof typeof translations

export const isNodeImageModel = (id: unknown): id is NodeImageModel => typeof id === 'string' && Object.hasOwn(images, id)
export const isNodeEmbeddingModel = (id: unknown): id is NodeEmbeddingModel => typeof id === 'string' && Object.hasOwn(embeddings, id)

export const isNodeTranslationModel = (id: unknown): id is NodeTranslationModel => typeof id === 'string' && Object.hasOwn(translations, id)

const metadataLimits = new Map([['config.json', 4524], ['tokenizer.json', 17_082_913], ['tokenizer_config.json', 282_683]])
export const assetLimit = (name: string, remaining: number) => name.endsWith('.onnx') ? remaining : metadataLimits.get(name) ?? 4096

export const verifyFile = async (directory: string, name: string, digest: string, limit: number) => {
    const path = join(directory, name)
    const info = await lstat(path)
    if (!info.isFile() || await realpath(path) !== path || info.size > limit) {
        throw new Error(`Invalid model file: ${name}`)
    }
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(path)) {
        hash.update(chunk)
    }
    if (hash.digest('hex') !== digest) {
        throw new Error(`Unexpected model digest: ${name}`)
    }
    return info.size
}

export const verifiedRoot = async (mirror: string) => {
    // A trailing separator makes lstat follow the final symbolic link.
    const path = resolve(mirror)
    if (!(await lstat(path)).isDirectory()) {
        throw new TypeError('Invalid model root')
    }
    return realpath(path)
}

export const verifiedDirectory = async (mirror: string, id: NodeModel, model: { revision: string, weightsBytes: number, repository?: string }) => {
    const directory = join(await verifiedRoot(mirror), model.repository ?? id, 'resolve', model.revision)
    if (await realpath(directory) !== directory) {
        throw new Error('Invalid model file directory')
    }
    const files = await readdir(directory, { recursive: true, withFileTypes: true })
    if (files.some(file => !file.isDirectory() && !file.isFile())) {
        throw new Error('Model assets must be regular files or directories')
    }
    let remaining = model.weightsBytes
    for (const [name, digest] of Object.entries(manifests[id])) {
        const size = await verifyFile(directory, name, digest, assetLimit(name, remaining))
        if (name.endsWith('.onnx')) {
            remaining -= size
        }
    }
    if (remaining !== 0) {
        throw new Error('Unexpected total model size')
    }
    return directory
}
