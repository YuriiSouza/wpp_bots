// Formato dos dados do app na planilha de sync (mesmo arquivo no desktop e no mobile).
// Cada tipo de dado fica numa guia própria, em linhas [chave, parte, valor, exportadoEm];
// o valor (JSON) é fatiado em partes de SHEETS_CHUNK caracteres. Guias menores = envios menores,
// e uma guia que falhar não derruba as outras.

/** Caracteres por célula. O limite do Google é 50 000; a folga cobre caracteres especiais e mudanças de contagem. */
export const SHEETS_CHUNK = 30_000
/** Caracteres por envio (cada PUT). JSON dentro de JSON dobra as aspas; 1 M fica longe do limite de ~10 MB do Google. */
export const SHEETS_BATCH_CHARS = 1_000_000

/** Guia geral (e a antiga guia única — dados antigos nela são lidos e movidos para a guia certa). */
export const GENERAL_TAB = 'app-data'

/** Guias de dados, na ordem de leitura. `match` decide a guia de cada chave; a primeira que casar vence. */
export const DATA_TABS: { tab: string; match: (key: string) => boolean }[] = [
  { tab: 'motoristas', match: k => k.startsWith('spx:drivers') || k === 'spx:fiorino-driver-ids' },
  { tab: 'workpref', match: k => k === 'spx:workpref' },
  { tab: 'callup', match: k => k === 'spx:callup' || k.startsWith('spx:callup-contatados:') },
  { tab: 'pacotes', match: k => k === 'spx:fwdorder' },
  { tab: 'ds', match: k => k === 'spx_ds_result' || k === 'local:ds-routes' },
  { tab: 'rotas-pacotes', match: k => k.startsWith('local:ct:') },
  { tab: 'rotas', match: k => /^spx:(routes|overrides|noshow-|novatos-log|routing-sheet-links)/.test(k) },
  { tab: 'carregamento', match: k => /^spx:(queue|dock-|load-windows|urgentes)/.test(k) },
]

/** Todas as guias de dados, a geral por último. */
export const ALL_DATA_TABS = [...DATA_TABS.map(t => t.tab), GENERAL_TAB]

/** Guia onde a chave é gravada. */
export function tabForKey(key: string): string {
  return DATA_TABS.find(t => t.match(key))?.tab ?? GENERAL_TAB
}

export const HEADER = ['key', 'part', 'value', 'exportedAt']

/** Linhas de uma guia (com cabeçalho), em ordem de chave para o resultado ser estável entre computadores. */
export function buildRows(entries: [string, string][], now: string): string[][] {
  const rows: string[][] = [HEADER]
  for (const [key, value] of [...entries].sort((a, b) => a[0].localeCompare(b[0]))) {
    for (let i = 0, part = 0; i < Math.max(value.length, 1); i += SHEETS_CHUNK, part++) {
      rows.push([key, String(part), value.slice(i, i + SHEETS_CHUNK), now])
    }
  }
  return rows
}

/** Junta as partes de volta em chave → valor. */
export function parseRows(rows: unknown[][]): Map<string, string> {
  const parts = new Map<string, string[]>()
  for (let i = 1; i < rows.length; i++) {
    const [key, part, value] = rows[i].map(c => (c == null ? '' : String(c)))
    if (!key) continue
    const arr = parts.get(key) ?? []
    arr[Number(part) || 0] = value
    parts.set(key, arr)
  }
  return new Map([...parts].map(([k, arr]) => [k, arr.join('')]))
}

/** Separa as chaves por guia. Toda guia de dados aparece (vazia se não tiver nada). */
export function groupByTab(entries: Map<string, string>): Map<string, [string, string][]> {
  const out = new Map<string, [string, string][]>(ALL_DATA_TABS.map(t => [t, []]))
  for (const e of entries) out.get(tabForKey(e[0]))!.push(e)
  return out
}

/** Intervalos de linhas [início, fim) de cada envio, sem passar de `maxChars` (uma linha grande vai sozinha). */
export function planBatches(rows: string[][], maxChars = SHEETS_BATCH_CHARS): [number, number][] {
  const out: [number, number][] = []
  let start = 0
  while (start < rows.length) {
    let end = start, size = 0
    while (end < rows.length) {
      const len = rows[end].reduce((s, c) => s + c.length, 0) + 32
      if (end > start && size + len > maxChars) break
      size += len; end++
    }
    out.push([start, end]); start = end
  }
  return out
}

/** Nome de intervalo A1 com a guia entre aspas (nomes com hífen exigem). */
export const a1 = (tab: string, range = '') => `'${tab.replace(/'/g, "''")}'${range ? '!' + range : ''}`
