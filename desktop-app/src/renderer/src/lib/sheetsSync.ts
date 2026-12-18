import { LOCAL_ONLY_KEYS } from './syncKeys'
import { diskStore } from './diskStore'
import { mergeStored } from './syncMerge'
import { CAMERA_TAB, arrivalsToRows, mergeArrivals, rowsToArrivals, type DockArrival } from './dockCamera'
import { ALL_DATA_TABS, a1, buildRows, groupByTab, parseRows, planBatches, tabForKey } from './sheetsLayout'
const CONFIG_KEY = 'spx:sheets-config'
// spx_ds_result: resultado do DS · local:ds-routes: histórico rota a rota (tela Novatos, também no celular)
const EXTRA_KEYS = ['spx_ds_result', 'local:ds-routes']
const SPX_PREFIX = 'spx:'
// Chaves sincronizadas que ficam em disco (não no localStorage)
const DISK_SYNCED = ['spx:fwdorder']
// Chaves que NÃO somam: vale só o relatório mais recente (Pacotes é um retrato do momento)
// Pacotes das rotas (Calculation Tasks) por dia/turno — também vão para o Sheets
const CT_PREFIX = 'local:ct:'
// local:ds-routes é uma lista por data: o merge por-item deduplicaria por data e perderia rotas,
// então sincroniza como snapshot inteiro (o PC é quem o gera).
const REPLACE_KEYS = ['spx:fwdorder', 'local:ds-routes']
function newest(a: string | null, b: string | null): string | null {
  if (a == null) return b
  if (b == null) return a
  const t = (v: string) => { try { return Date.parse((JSON.parse(v) as { importedAt?: string }).importedAt ?? '') || 0 } catch { return 0 } }
  return t(b) > t(a) ? b : a
}
const LOCAL_ONLY = LOCAL_ONLY_KEYS

export interface SheetsConfig {
  spreadsheetId: string
}

const DEFAULT_SPREADSHEET_ID = '1LPsSbE5Jmgxrbe6ZKjq0ObBdDTOq7t5a3zLyqRBo0Y8'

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

function extractSpreadsheetId(urlOrId: string): string {
  const m = urlOrId.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/)
  return m ? m[1] : urlOrId.trim()
}

// ─── IPC bridge (o token OAuth do usuário é resolvido no processo main) ───────

async function sheetsRequest(opts: {
  spreadsheetId: string
  method: 'GET' | 'POST' | 'PUT'
  path: string // e.g. "/values/app-data"
  body?: unknown
}): Promise<unknown> {
  const id = extractSpreadsheetId(opts.spreadsheetId)
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${id}${opts.path}`
  return window.electron.ipcRenderer.invoke('sheets-request', {
    url,
    method: opts.method,
    body: opts.body ?? null,
  })
}

// ─── Leitura / gravação por guia (formato em sheetsLayout.ts) ────────────────

function syncedEntries(): Map<string, string> {
  const m = new Map<string, string>()
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)!
    if (LOCAL_ONLY.has(key)) continue
    if (key.startsWith(SPX_PREFIX) || EXTRA_KEYS.includes(key)) m.set(key, localStorage.getItem(key)!)
  }
  for (const key of [...DISK_SYNCED, ...diskStore.ctKeys()]) { const v = diskStore.getRaw(key); if (v !== null) m.set(key, v) }
  return m
}
const isDisk = (key: string) => DISK_SYNCED.includes(key) || key.startsWith(CT_PREFIX)
const isSynced = (key: string) => !LOCAL_ONLY.has(key) && (key.startsWith(SPX_PREFIX) || EXTRA_KEYS.includes(key) || key.startsWith(CT_PREFIX))

interface TabGrid { sheetId: number; rows: number; cols: number }

/** Guias que existem na planilha, com o tamanho da grade de cada uma. */
async function tabGrids(spreadsheetId: string): Promise<Map<string, TabGrid>> {
  const meta = (await sheetsRequest({ spreadsheetId, method: 'GET', path: '?fields=sheets.properties(title,sheetId,gridProperties(rowCount,columnCount))' })) as
    { sheets?: { properties: { title: string; sheetId: number; gridProperties?: { rowCount?: number; columnCount?: number } } }[] }
  return new Map((meta.sheets ?? []).map(s => [s.properties.title, { sheetId: s.properties.sheetId, rows: s.properties.gridProperties?.rowCount ?? 0, cols: s.properties.gridProperties?.columnCount ?? 0 }]))
}
const existingTabs = async (spreadsheetId: string) => new Set((await tabGrids(spreadsheetId)).keys())

/**
 * Garante que a guia existe e tem pelo menos `rows` linhas × `cols` colunas.
 * O Google não aumenta a guia ao gravar com values.update: passar da última linha dá
 * "exceeds grid limits" (a app-data tinha 2 491 linhas e os dados passaram disso).
 */
async function ensureGrid(spreadsheetId: string, tab: string, rows: number, cols: number) {
  const g = (await tabGrids(spreadsheetId)).get(tab)
  if (!g) {
    await sheetsRequest({ spreadsheetId, method: 'POST', path: ':batchUpdate', body: { requests: [{ addSheet: { properties: { title: tab, gridProperties: { rowCount: rows, columnCount: cols } } } }] } })
    return
  }
  if (g.rows >= rows && g.cols >= cols) return
  await sheetsRequest({ spreadsheetId, method: 'POST', path: ':batchUpdate', body: { requests: [{ updateSheetProperties: {
    properties: { sheetId: g.sheetId, gridProperties: { rowCount: Math.max(g.rows, rows), columnCount: Math.max(g.cols, cols) } },
    fields: 'gridProperties.rowCount,gridProperties.columnCount',
  } }] } })
}

/** Lê as guias pedidas que existirem (uma chamada só). Guia ausente volta vazia. */
async function readTabs(spreadsheetId: string, tabs: string[]): Promise<Map<string, unknown[][]>> {
  const have = await existingTabs(spreadsheetId)
  const present = tabs.filter(t => have.has(t))
  const out = new Map<string, unknown[][]>(tabs.map(t => [t, []]))
  if (!present.length) return out
  const q = present.map(t => `ranges=${encodeURIComponent(a1(t))}`).join('&')
  const res = (await sheetsRequest({ spreadsheetId, method: 'GET', path: `/values:batchGet?${q}&valueRenderOption=UNFORMATTED_VALUE` })) as { valueRanges?: { values?: unknown[][] }[] }
  present.forEach((t, i) => out.set(t, res.valueRanges?.[i]?.values ?? []))
  return out
}

/** Todas as chaves da planilha (todas as guias de dados, inclusive as antigas na guia geral). */
async function readRemote(spreadsheetId: string): Promise<{ values: Map<string, string>; raw: Map<string, unknown[][]> }> {
  const raw = await readTabs(spreadsheetId, ALL_DATA_TABS)
  const values = new Map<string, string>()
  // A guia própria da chave vence; cópia antiga dela na guia geral só vale se não houver outra
  for (const [tab, rows] of raw) for (const [k, v] of parseRows(rows)) if (tabForKey(k) === tab || !values.has(k)) values.set(k, v)
  return { values, raw }
}

/** Grava uma guia por cima (em partes) e só no fim apaga as linhas que sobraram — a guia nunca fica vazia se falhar no meio. */
async function writeTab(spreadsheetId: string, tab: string, rows: string[][]) {
  const width = Math.max(1, ...rows.map(r => r.length))
  await ensureGrid(spreadsheetId, tab, rows.length + 1, width) // +1: a linha que o :clear do fim usa
  const lastCol = String.fromCharCode(64 + width)
  for (const [start, end] of planBatches(rows)) {
    await sheetsRequest({ spreadsheetId, method: 'PUT', path: `/values/${encodeURIComponent(a1(tab, `A${start + 1}:${lastCol}${end}`))}?valueInputOption=RAW`, body: { values: rows.slice(start, end) } })
  }
  await sheetsRequest({ spreadsheetId, method: 'POST', path: `/values/${encodeURIComponent(a1(tab, `A${rows.length + 1}:${lastCol}`))}:clear` })
}

/** Junta o que está no app com o que está na planilha (nada é apagado) e grava o resultado no app. */
function mergeIntoLocal(remote: Map<string, string>): Map<string, string> {
  const local = syncedEntries()
  const merged = new Map<string, string>()
  for (const key of new Set([...local.keys(), ...remote.keys()])) {
    if (!isSynced(key)) continue
    const v = REPLACE_KEYS.includes(key)
      ? newest(local.get(key) ?? null, remote.get(key) ?? null)
      : mergeStored(local.get(key) ?? null, remote.get(key) ?? null)
    if (v == null) continue
    merged.set(key, v)
    if (v !== local.get(key) && isDisk(key)) { diskStore.set(key, JSON.parse(v)); continue }
    if (v !== local.get(key)) { try { localStorage.setItem(key, v) } catch { /* sem espaço: fica só na planilha */ } }
  }
  return merged
}

export interface SyncReport { written: number; added: number; missing: string[]; tabsWritten: string[]; failed: { tab: string; error: string }[] }

/** Envia: lê a planilha, soma com o app e regrava só as guias que mudaram. Uma guia com erro não impede as outras. Depois confere. */
export async function pushToSheets(): Promise<SyncReport> {
  const cfg = getSheetsConfig()
  const remote = await readRemote(cfg.spreadsheetId)
  const before = syncedEntries().size
  const merged = mergeIntoLocal(remote.values)
  const now = new Date().toISOString()
  const tabsWritten: string[] = []
  const failed: { tab: string; error: string }[] = []
  for (const [tab, entries] of groupByTab(merged)) {
    // Sem mudança na guia (mesmas chaves e valores): não regrava
    const current = parseRows(remote.raw.get(tab) ?? [])
    const same = current.size === entries.length && entries.every(([k, v]) => current.get(k) === v)
    if (same) continue
    try { await writeTab(cfg.spreadsheetId, tab, buildRows(entries, now)); tabsWritten.push(tab) }
    catch (e) { failed.push({ tab, error: e instanceof Error ? e.message : String(e) }) }
  }
  // Conferência: relê e compara chave a chave
  const check = await readRemote(cfg.spreadsheetId)
  const missing = [...merged].filter(([k, v]) => check.values.get(k) !== v).map(([k]) => k)
  return { written: merged.size, added: Math.max(0, merged.size - before), missing, tabsWritten, failed }
}

/** Baixa: soma o que está na planilha com o que está no app (o app não perde nada). */
export async function pullFromSheets(): Promise<{ restored: number }> {
  const cfg = getSheetsConfig()
  const remote = await readRemote(cfg.spreadsheetId)
  mergeIntoLocal(remote.values)
  return { restored: remote.values.size }
}

// ─── Test connection ──────────────────────────────────────────────────────────

export async function testSheetsConnection(cfg: SheetsConfig): Promise<{ ok: boolean; error?: string; title?: string }> {
  try {
    const id = extractSpreadsheetId(cfg.spreadsheetId)
    const result = (await window.electron.ipcRenderer.invoke('sheets-request', {
      url: `https://sheets.googleapis.com/v4/spreadsheets/${id}?fields=properties.title`,
      method: 'GET',
      body: null,
    })) as { properties?: { title?: string }; error?: { message?: string } }
    if (result?.error) return { ok: false, error: result.error.message ?? 'Erro desconhecido' }
    return { ok: true, title: result?.properties?.title }
  } catch (err) {
    const msg = String(err)
    if (msg.includes('NOT_SIGNED_IN')) return { ok: false, error: 'Entre com sua conta Google primeiro.' }
    return { ok: false, error: msg }
  }
}

// ─── Câmera das mesas: guia própria, atualizada a cada minuto ────────────────

/**
 * Lê a guia da câmera e junta com as chegadas deste computador. Se `push`, regrava a guia (só as de
 * `retentionDays` dias) — quem roda a câmera envia; os outros computadores só leem para acompanhar.
 */
export async function syncCameraArrivals(local: DockArrival[], push: boolean, retentionDays: number): Promise<DockArrival[]> {
  const cfg = getSheetsConfig()
  const raw = (await readTabs(cfg.spreadsheetId, [CAMERA_TAB])).get(CAMERA_TAB) ?? []
  const remote = rowsToArrivals(raw)
  const merged = mergeArrivals(local, remote)
  if (push) {
    const limit = Date.now() - retentionDays * 86_400_000
    const keep = merged.filter(a => a.arrivedAt >= limit)
    const rows = arrivalsToRows(keep).map(r => r.map(String))
    const before = raw.map(r => r.map(c => (c == null ? '' : String(c))))
    if (JSON.stringify(rows) !== JSON.stringify(before.slice(0, rows.length)) || before.length !== rows.length) await writeTab(cfg.spreadsheetId, CAMERA_TAB, rows)
  }
  return merged
}
