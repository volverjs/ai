import type { LanguagePrediction } from '../types/translation.js'
import { eld } from 'eld/extrasmall'

export const detectLocally = (text: string): LanguagePrediction[] => {
    const result = eld.detect(text)
    if (!result.language || !result.isReliable()) {
        return []
    }
    const scores = Object.entries(result.getScores())
    scores.sort((a, b) => b[1] - a[1])
    return scores.slice(0, 3).map(([detectedLanguage, confidence]) => ({ detectedLanguage, confidence }))
}
