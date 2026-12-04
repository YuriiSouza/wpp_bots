import AsyncStorage from '@react-native-async-storage/async-storage'

// Sync in-memory mirror of AsyncStorage exposed as `localStorage`, so the lib code shared with desktop runs unchanged.
const mem = new Map<string, string>()
const dirty = new Set<string>()
const listeners = new Set<() => void>()
const DIRTY_KEY = '__dirty_keys'
let flushTimer: ReturnType<typeof setTimeout> | null = null
const pendingWrites = new Map<string, string | null>()

function scheduleFlush() {
  if (flushTimer) return
  flushTimer = setTimeout(async () => {
    flushTimer = null
    const writes = [...pendingWrites]
    pendingWrites.clear()
    const sets = writes.filter(([, v]) => v !== null) as [string, string][]
    const removes = writes.filter(([, v]) => v === null).map(([k]) => k)
    if (sets.length) await AsyncStorage.multiSet(sets)
    if (removes.length) await AsyncStorage.multiRemove(removes)
    await AsyncStorage.setItem(DIRTY_KEY, JSON.stringify([...dirty]))
  }, 300)
}

function notify() { listeners.forEach(l => l()) }

const shim: Storage = {
  get length() { return mem.size },
  key(i: number) { return [...mem.keys()][i] ?? null },
  getItem(k: string) { return mem.has(k) ? mem.get(k)! : null },
  setItem(k: string, v: string) {
    v = String(v)
    if (mem.get(k) === v) return
    mem.set(k, v); dirty.add(k); pendingWrites.set(k, v); scheduleFlush(); notify()
  },
  removeItem(k: string) {
    if (!mem.has(k)) return
    mem.delete(k); dirty.add(k); pendingWrites.set(k, null); scheduleFlush(); notify()
  },
  clear() { [...mem.keys()].forEach(k => shim.removeItem(k)) },
}

;(globalThis as unknown as { localStorage: Storage }).localStorage = shim

export async function hydrateStorage() {
  const keys = (await AsyncStorage.getAllKeys()).filter(k => k !== DIRTY_KEY)
  const pairs = await AsyncStorage.multiGet(keys)
  for (const [k, v] of pairs) if (v !== null) mem.set(k, v)
  try { for (const k of JSON.parse((await AsyncStorage.getItem(DIRTY_KEY)) ?? '[]')) dirty.add(k) } catch {}
}

export const storage = {
  subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } },
  dirtyKeys: () => [...dirty],
  clearDirty() { dirty.clear(); AsyncStorage.setItem(DIRTY_KEY, '[]') },
  // Replace local values with remote ones without marking them dirty.
  applyRemote(entries: Map<string, string>, keep: (k: string) => boolean) {
    for (const [k, v] of entries) {
      if (dirty.has(k)) continue
      mem.set(k, v); pendingWrites.set(k, v)
    }
    for (const k of [...mem.keys()]) {
      if (keep(k) && !entries.has(k) && !dirty.has(k)) { mem.delete(k); pendingWrites.set(k, null) }
    }
    scheduleFlush(); notify()
  },
}

// Shared SPX fetchers call window.electron.ipcRenderer.invoke('spx-post'); on mobile there is no CORS, so plain fetch works.
// planilhas.ts / fiorinoOverride.ts call 'sheets-request' to read Google Sheets; no main process here, so we fetch
// directly with the user's OAuth token (same token the sync uses).
;(globalThis as unknown as { window: unknown }).window = globalThis
;(globalThis as unknown as { electron: unknown }).electron = {
  ipcRenderer: {
    async invoke(channel: string, arg: Record<string, unknown>) {
      if (channel === 'spx-post') {
        const a = arg as { url: string; headers: Record<string, string>; body: string }
        const res = await fetch(a.url, { method: 'POST', headers: a.headers, body: a.body })
        return res.text()
      }
      if (channel === 'sheets-request') {
        const a = arg as { url: string; method?: 'GET' | 'POST' | 'PUT'; body?: unknown }
        // Dynamic import avoids a circular dependency at module load time.
        const { getValidAccessToken } = await import('./googleAuth')
        let token: string
        try { token = await getValidAccessToken() } catch { throw new Error('NOT_SIGNED_IN') }
        const method = a.method ?? 'GET'
        const res = await fetch(a.url, {
          method,
          headers: { Authorization: `Bearer ${token}`, ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }) },
          body: method === 'GET' || a.body == null ? undefined : JSON.stringify(a.body),
        })
        return res.json()
      }
      throw new Error(`Canal não suportado no celular: ${channel}`)
    },
  },
}
