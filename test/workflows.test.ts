import { readdirSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { parse } from 'yaml'

type Job = { uses?: string, steps?: { uses?: string }[] }

it('pins external actions and reusable workflows to full commit SHAs', () => {
    const directory = '.github/workflows'
    const files = readdirSync(directory).filter(name => /\.ya?ml$/.test(name))
    expect(files.length).toBeGreaterThan(0)
    for (const file of files) {
        const { jobs }: { jobs: Record<string, Job> } = parse(readFileSync(`${directory}/${file}`, 'utf8'))
        for (const job of Object.values(jobs)) {
            for (const { uses } of [job, ...(job.steps ?? [])]) {
                if (uses && !uses.startsWith('./')) {
                    expect(uses, `${file}: ${uses}`).toMatch(/@[a-f0-9]{40}$/i)
                }
            }
        }
    }
})
