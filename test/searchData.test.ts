import { describe, expect, it } from 'vitest'
import catalog from '../docs/assets/search-catalog.json'
import sample from '../docs/assets/search-sample.json'
import { fieldValues, parseSearchData } from '../docs/utils/searchData'

describe('local search data', () => {
    it('keeps demo products distinguishable even without their model codes', () => {
        const rows = [...sample.items, ...catalog.items]
        expect(new Set(rows.map(row => row.id)).size).toBe(rows.length)
        const names = catalog.items.map(item => item.title.replace(/^[A-Z]+[-/_]\d+ /, ''))
        expect(new Set(names).size).toBe(catalog.items.length)
        expect(new Set(catalog.items.map(item => item.description)).size).toBe(catalog.items.length)
    })

    it('handles a BOM, semicolons, quotes, embedded line breaks and string IDs', () => {
        const data = parseSearchData('﻿id;title\r\n001;"A; B"\r\n002;"two\r\nlines"', 'csv')
        expect(data).toEqual([{ id: '001', title: 'A; B' }, { id: '002', title: 'two\r\nlines' }])
    })

    it('rejects invalid files and duplicate columns', () => {
        expect(() => parseSearchData('id,id\n1,2', 'csv')).toThrow('unique')
        expect(() => parseSearchData('id,title\n1,foo\n2,foo,bar', 'csv')).toThrow()
        expect(() => parseSearchData('id,title\n1,foo\n"', 'csv')).toThrow('quotes')
        for (const data of ['[]', '{}', '[1]', '[{"id":1,"text":{}}]', '[{"id":1}]']) {
            expect(() => parseSearchData(data, 'json')).toThrow()
        }
    })

    it('counts CSV records rather than silently truncating data after blank lines', () => {
        const text = ['id,title', ...Array.from<string>({ length: 20 }).fill(''), ...Array.from({ length: 1000 }, (_, i) => `${i},product`)].join('\n')
        expect(parseSearchData(text, 'csv').at(-1)?.id).toBe('999')
        expect(() => parseSearchData(`${text}\n1000,extra`, 'csv')).toThrow('1000')
    })

    it('displays only selected own fields', () => {
        const rows = parseSearchData('[{"id":1,"name":"Caffè","note":"hidden"}]', 'json')
        expect(fieldValues(rows[0], ['constructor', 'id', 'name'])).toEqual(['1', 'Caffè'])
    })
})
