import { describe, it, expect } from 'vitest'
import { tabForKey, buildRows, parseRows, groupByTab, planBatches, SHEETS_CHUNK, GENERAL_TAB } from '../renderer/src/lib/sheetsLayout'

describe('sheetsLayout', () => {
  it('cada tipo de dado vai para a sua guia', () => {
    expect(tabForKey('spx:drivers')).toBe('motoristas')
    expect(tabForKey('spx:routes:2026-12-18:AM')).toBe('rotas')
    expect(tabForKey('local:ct:2026-12-18:AM')).toBe('rotas-pacotes')
    expect(tabForKey('spx:fwdorder')).toBe('pacotes')
    expect(tabForKey('spx:queue:2026-12-18:AM')).toBe('carregamento')
    expect(tabForKey('spx:global-config')).toBe(GENERAL_TAB)
  })
  it('fatia e remonta valores grandes', () => {
    const big = 'x'.repeat(SHEETS_CHUNK * 2 + 10)
    const rows = buildRows([['spx:drivers', big], ['spx:callup', '{}']], 'now')
    expect(rows.slice(1).every(r => r[2].length <= SHEETS_CHUNK)).toBe(true)
    const back = parseRows(rows)
    expect(back.get('spx:drivers')).toBe(big)
    expect(back.get('spx:callup')).toBe('{}')
  })
  it('lê números vindos do Sheets como texto', () => {
    expect(parseRows([['key', 'part', 'value'], ['k', 0, 123]]).get('k')).toBe('123')
  })
  it('agrupa por guia com todas as guias presentes', () => {
    const g = groupByTab(new Map([['spx:drivers', '[]']]))
    expect(g.get('motoristas')).toEqual([['spx:drivers', '[]']])
    expect(g.get(GENERAL_TAB)).toEqual([])
  })
  it('envios não passam do limite', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ['k' + i, '0', 'y'.repeat(400), 'now'])
    const b = planBatches(rows, 1000)
    expect(b.length).toBeGreaterThan(1)
    expect(b[0][0]).toBe(0)
    expect(b[b.length - 1][1]).toBe(10)
  })
})
