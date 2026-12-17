import Papa from 'papaparse'

export type SearchRow = Record<string, string | number | null>

export const fieldValues = (row: SearchRow, fields: string[]) => fields
    .filter(field => Object.hasOwn(row, field) && row[field] != null)
    .map(field => String(row[field]).trim())
    .filter(Boolean)

export const maxFileSize = 1024 * 1024
const maxRecords = 1000
const maxFields = 40

const parseCsv = (source: string) => {
    const rows: string[][] = []
    const { meta } = Papa.parse(source, { skipEmptyLines: 'greedy', delimitersToGuess: [',', ';', '\t'], preview: 1 })
    // Papa's preview counts physical lines. Skipping empty rows during parsing can also hide quote errors.
    Papa.parse<string[]>(source, {
        delimiter: meta.delimiter,
        step({ data, errors }) {
            if (errors.length) {
                throw new TypeError('Check the CSV delimiter, quotes and column headers.')
            }
            if (data.length === 1 && !data[0].trim()) {
                return
            }
            if (rows.length > maxRecords) {
                throw new RangeError(`Provide at most ${maxRecords} CSV records.`)
            }
            rows.push(data)
        },
    })
    const [header, ...records] = rows
    const fields = header?.map(field => field.trim())
    if (!fields?.length || fields.includes('') || new Set(fields).size !== fields.length) {
        throw new TypeError('CSV column names must be non-empty and unique.')
    }
    if (fields.length > maxFields) {
        throw new RangeError(`Choose a file with at most ${maxFields} columns.`)
    }
    return records.map((row, i) => {
        if (row.length !== fields.length) {
            throw new RangeError(`Wrong column count in CSV record ${i + 1}.`)
        }
        return Object.fromEntries(fields.map((field, j) => [field, row[j]]))
    })
}

export const parseSearchData = (text: string, format: 'json' | 'csv'): SearchRow[] => {
    const source = text.replace(/^\uFEFF/, '')
    const data: unknown = format === 'json' ? JSON.parse(source) : parseCsv(source)
    if (!Array.isArray(data) || !data.length || data.length > maxRecords) {
        throw new RangeError(`Provide an array or CSV table with 1 to ${maxRecords} records.`)
    }
    const columns = new Set<string>()
    for (const row of data) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) {
            throw new TypeError('Each record must be an object.')
        }
        for (const [field, value] of Object.entries(row)) {
            if (!field.trim() || !(value === null || typeof value === 'string' || typeof value === 'number')) {
                throw new TypeError('Use named columns containing only text, numbers or null.')
            }
            columns.add(field)
        }
    }
    if (columns.size < 2 || columns.size > maxFields) {
        throw new RangeError(`Provide 2 to ${maxFields} columns including a unique ID.`)
    }
    return data
}
