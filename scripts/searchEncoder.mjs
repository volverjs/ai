import { Embedding } from '@volverjs/ai/node'

export const multilingual = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2'
export const searchEncoder = (modelPath, model = multilingual) => new Embedding({ modelPath, model })
