import { LOCAL_ONLY_KEYS } from './syncKeys'
import { storage } from './storage'
import { getValidAccessToken } from './googleAuth'
import { ALL_DATA_TABS, a1, buildRows, parseRows, planBatches, tabForKey } from './sheetsLayout'

const CONFIG_KEY = 'spx:sheets-config'
const LAST_SYNC_KEY = 'mobile:last-sync'
export const DEFAULT_SPREADSHEET_ID = '1LPsSbE5Jmgxrbe6ZKjq0ObBdDTOq7t5a3zLyqRBo0Y8'

export interface SheetsConfig {
  spreadsheetId: string
}

const LOCAL_ONLY = LOCAL_ONLY_KEYS
// Mantém em paridade com o app do PC (sheetsSync.ts): além de spx:* e spx_ds_result,
// sincroniza os pacotes das rotas (local:ct:DIA:TURNO) e o histórico de rotas do DS
// (local:ds-routes, usado pela tela Novatos). O PC é quem produz esses dados.
const EXTRA_SYNCED = new Set(['spx_ds_result', 'local:ds-routes'])
const isSynced = (k: string) => !LOCAL_ONLY.has(k) && (k.startsWith('spx:') || k.startsWith('local:ct:') || EXTRA_SYNCED.has(k))

export function getSheetsConfig(): SheetsConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed?.spreadsheetId) return { spreadsheetId: parsed.spreadsheetId }
    }
  } catch {}
  return { spreadsheetId: DEFAULT_SPREADSHEET_ID }
}

export function saveSheetsConfig(cfg: SheetsConfig) {
  localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg))
}

export function getLastSync(): string | null {
  return localStorage.getItem(LAST_SYNC_KEY)
}

function spreadsheetId(urlOrId: string) {
  const m = urlOrId.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/)
  return m ? m[1] : urlOrId.trim()
}

/** Tempo máximo de uma chamada ao Google (ms). */
const TIMEOUT_MS = 90_000

async function api(cfg: SheetsConfig, method: string, path: string, body?: unknown) {
  const token = await getValidAccessToken()
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId(cfg.spreadsheetId)}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    })
    const text = await res.text()
    let data: Record<string, unknown> & { error?: { message?: string } }
    try { data = JSON.parse(text) } catch { throw new Error(`Google Sheets (HTTP ${res.status}): ${res.status === 413 ? 'envio grande demais' : text.slice(0, 120)}`) }
    if (data.error) throw new Error(data.error.message ?? `Erro ${res.status} no Sheets`)
    return data
  } catch (e) {
    if (ctrl.signal.aborted) throw new Error(`o Google não respondeu em ${TIMEOUT_MS / 1000} s`)
    throw e
  } finally {
    clearTimeout(timer)
  }
}

interface TabGrid { sheetId: number; rows: number; cols: number }

async function tabGrids(cfg: SheetsConfig): Promise<Map<string, TabGrid>> {
  const meta = await api(cfg, 'GET', '?fields=sheets.properties(title,sheetId,gridProperties(rowCount,columnCount))') as
    { sheets?: { properties: { title: string; sheetId: number; gridProperties?: { rowCount?: number; columnCount?: number } } }[] }
  return new Map((meta.sheets ?? []).map(s => [s.properties.title, { sheetId: s.properties.sheetId, rows: s.properties.gridProperties?.rowCount ?? 0, cols: s.properties.gridProperties?.columnCount ?? 0 }]))
}
async function existingTabs(cfg: SheetsConfig): Promise<Set<string>> {
  return new Set((await tabGrids(cfg)).keys())
}

/** Garante a guia com pelo menos rows × cols (o Google não aumenta a guia ao gravar: "exceeds grid limits"). */
async function ensureGrid(cfg: SheetsConfig, tab: string, rows: number, cols: number) {
  const g = (await tabGrids(cfg)).get(tab)
  if (!g) {
    await api(cfg, 'POST', ':batchUpdate', { requests: [{ addSheet: { properties: { title: tab, gridProperties: { rowCount: rows, columnCount: cols } } } }] })
    return
  }
  if (g.rows >= rows && g.cols >= cols) return
  await api(cfg, 'POST', ':batchUpdate', { requests: [{ updateSheetProperties: {
    properties: { sheetId: g.sheetId, gridProperties: { rowCount: Math.max(g.rows, rows), columnCount: Math.max(g.cols, cols) } },
    fields: 'gridProperties.rowCount,gridProperties.columnCount',
  } }] })
}

/** Lê todas as guias de dados que existirem, numa chamada. */
async function readRemote(cfg: SheetsConfig, have: Set<string>): Promise<{ values: Map<string, string>; byTab: Map<string, Map<string, string>> }> {
  const present = ALL_DATA_TABS.filter(t => have.has(t))
  const byTab = new Map<string, Map<string, string>>()
  const values = new Map<string, string>()
  if (!present.length) return { values, byTab }
  const q = present.map(t => `ranges=${encodeURIComponent(a1(t))}`).join('&')
  const res = await api(cfg, 'GET', `/values:batchGet?${q}&valueRenderOption=UNFORMATTED_VALUE`) as { valueRanges?: { values?: unknown[][] }[] }
  present.forEach((t, i) => {
    const m = parseRows(res.valueRanges?.[i]?.values ?? [])
    byTab.set(t, m)
    for (const [k, v] of m) if (tabForKey(k) === t || !values.has(k)) values.set(k, v) // guia própria vence a cópia antiga da geral
  })
  return { values, byTab }
}

/** Grava a guia por cima, em partes, e só no fim apaga as linhas que sobraram (nunca limpa antes). */
async function writeTab(cfg: SheetsConfig, have: Set<string>, tab: string, rows: string[][]) {
  await ensureGrid(cfg, tab, rows.length + 1, 4) // +1: a linha que o :clear do fim usa
  have.add(tab)
  for (const [start, end] of planBatches(rows)) {
    await api(cfg, 'PUT', `/values/${encodeURIComponent(a1(tab, `A${start + 1}:D${end}`))}?valueInputOption=RAW`, { values: rows.slice(start, end) })
  }
  await api(cfg, 'POST', `/values/${encodeURIComponent(a1(tab, `A${rows.length + 1}:D`))}:clear`, {})
}

export async function testConnection(cfg: SheetsConfig): Promise<string> {
  const res = await api(cfg, 'GET', '?fields=properties.title') as { properties?: { title?: string } }
  return res.properties?.title ?? '(sem título)'
}

// Baixa a planilha, mantém as edições locais feitas desde o último sync e regrava só as guias dessas edições.
export async function syncWithSheets(): Promise<{ pulled: number; pushed: number }> {
  const cfg = getSheetsConfig()
  const have = await existingTabs(cfg)
  const remote = await readRemote(cfg, have)
  const localEdits = storage.dirtyKeys().filter(isSynced)
  storage.applyRemote(new Map([...remote.values].filter(([k]) => isSynced(k))), isSynced)

  if (localEdits.length) {
    const now = new Date().toISOString()
    // A guia geral antiga pode ter chaves de outras guias: elas vão para a guia certa e saem da geral
    const tabs = new Set(localEdits.map(tabForKey))
    for (const [tab, m] of remote.byTab) for (const k of m.keys()) if (tabForKey(k) !== tab) { tabs.add(tab); tabs.add(tabForKey(k)) }
    for (const tab of tabs) {
      const entries = new Map([...remote.values].filter(([k]) => tabForKey(k) === tab))
      for (const k of localEdits) {
        if (tabForKey(k) !== tab) continue
        const v = localStorage.getItem(k)
        if (v === null) entries.delete(k)
        else entries.set(k, v)
      }
      await writeTab(cfg, have, tab, buildRows([...entries], now))
    }
  }
  storage.clearDirty()
  localStorage.setItem(LAST_SYNC_KEY, new Date().toISOString())
  return { pulled: remote.values.size, pushed: localEdits.length }
}
