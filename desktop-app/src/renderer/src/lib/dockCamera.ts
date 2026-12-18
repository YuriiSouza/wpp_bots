// Monitoramento das mesas pela câmera: vagas desenhadas sobre a imagem, ocupação por veículo detectado
// e casamento da chegada com a chamada do SPX (fila do carregamento) para medir a demora real do motorista.
import { dockKey } from './spxQueueFetcher'
import type { QueueEntry } from './queueListParser'
import { diskStore } from './diskStore'

/** Vaga de uma mesa na imagem, em frações da largura/altura do vídeo (0–1). */
export interface Bay { id: string; dock: string; x: number; y: number; w: number; h: number }

export interface CameraConfig {
  deviceId: string
  bays: Bay[]
  minScore: number       // confiança mínima da detecção (0–1)
  dwellSec: number       // segundos com veículo parado na vaga para contar como chegada
  leaveSec: number       // segundos sem veículo para considerar a vaga livre de novo
  lateMin: number        // demora (min) a partir da qual a chegada fica vermelha
  retentionDays: number  // por quantos dias guardar o histórico e as fotos
  showPeople: boolean    // desenhar pessoas andando (não contam para ocupar vaga)
}

export const DEFAULT_CAMERA_CONFIG: CameraConfig = {
  deviceId: '', bays: [], minScore: 0.3, dwellSec: 5, leaveSec: 10, lateMin: 5, retentionDays: 30, showPeople: true,
}

// Fica só neste computador: 'local:' fora de 'local:ct:' não vai para a planilha de sync.
const CONFIG_KEY = 'local:dock-cam:config'
export const arrivalsKey = (day: string) => `local:dock-arrivals:${day}`
export const ARRIVALS_PREFIX = 'local:dock-arrivals:'

/** Configuração da câmera salva neste computador (com os padrões para campos que faltarem). */
export function getCameraConfig(): CameraConfig {
  try { return { ...DEFAULT_CAMERA_CONFIG, ...JSON.parse(localStorage.getItem(CONFIG_KEY) ?? '{}') } } catch { return DEFAULT_CAMERA_CONFIG }
}
export function saveCameraConfig(c: CameraConfig) {
  try { localStorage.setItem(CONFIG_KEY, JSON.stringify(c)) } catch { /* sem espaço */ }
}

/** Caixa de um veículo em frações da imagem. */
export interface NormBox { x: number; y: number; w: number; h: number; label: string; score: number }

/** O veículo está na vaga se o centro da caixa dele cai dentro dela (a câmera é alta, a caixa pode vazar para a vaga vizinha). */
export function boxInBay(b: NormBox, bay: Bay): boolean {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2
  return cx >= bay.x && cx <= bay.x + bay.w && cy >= bay.y && cy <= bay.y + bay.h
}

export type BayState =
  | { kind: 'free' }
  | { kind: 'arriving'; since: number }
  | { kind: 'occupied'; since: number; arrivalId: string }
  | { kind: 'leaving'; since: number; arrivedAt: number; arrivalId: string }

export type BayEvent = { type: 'arrived'; bay: Bay; at: number } | { type: 'left'; bay: Bay; at: number; arrivalId: string }

/**
 * Avança o estado de cada vaga com as detecções do quadro atual (`now` em ms).
 * Chegada = veículo presente sem interrupção por `dwellSec`; saída = ausente por `leaveSec`
 * (tolerância a quadros em que o modelo não enxerga o veículo, ex.: alguém passando na frente).
 * `newArrivalId` cria o id da chegada (o chamador grava o registro).
 */
export function stepBays(
  states: Record<string, BayState>, bays: Bay[], boxes: NormBox[], now: number,
  cfg: Pick<CameraConfig, 'dwellSec' | 'leaveSec'>, newArrivalId: () => string,
): { states: Record<string, BayState>; events: BayEvent[] } {
  const next: Record<string, BayState> = {}
  const events: BayEvent[] = []
  for (const bay of bays) {
    const present = boxes.some(b => boxInBay(b, bay))
    const s = states[bay.id] ?? { kind: 'free' }
    if (s.kind === 'free') next[bay.id] = present ? { kind: 'arriving', since: now } : s
    else if (s.kind === 'arriving') {
      if (!present) next[bay.id] = { kind: 'free' }
      else if (now - s.since >= cfg.dwellSec * 1000) {
        const id = newArrivalId()
        next[bay.id] = { kind: 'occupied', since: s.since, arrivalId: id }
        events.push({ type: 'arrived', bay, at: s.since }) // chegada = quando o veículo apareceu, não quando confirmou
      } else next[bay.id] = s
    } else if (s.kind === 'occupied') next[bay.id] = present ? s : { kind: 'leaving', since: now, arrivedAt: s.since, arrivalId: s.arrivalId }
    else {
      if (present) next[bay.id] = { kind: 'occupied', since: s.arrivedAt, arrivalId: s.arrivalId }
      else if (now - s.since >= cfg.leaveSec * 1000) { next[bay.id] = { kind: 'free' }; events.push({ type: 'left', bay, at: s.since, arrivalId: s.arrivalId }) }
      else next[bay.id] = s
    }
  }
  return { states: next, events }
}

/** Chegada registrada de um veículo numa mesa. Horários em ms (epoch). */
export interface DockArrival {
  id: string
  dock: string
  arrivedAt: number
  leftAt?: number
  calledAt?: number
  driverId?: string
  driverName?: string
  atId?: string
  delaySec?: number      // chegada na vaga − chamada no SPX
  snapshot?: string      // JPEG (data URL) do momento da chegada — só neste computador
}

/** Janela em que uma chamada do SPX pode ser a que trouxe o veículo: até 2 h antes da chegada. */
const MATCH_BEFORE_MS = 2 * 60 * 60 * 1000
/** Tolerância para relógios fora de sincronia / chamada registrada logo depois de o motorista encostar (ms). */
const MATCH_AFTER_MS = 60 * 1000

/** A chamada do SPX para esta mesa mais recente antes da chegada (ou null). */
export function matchCall(dock: string, arrivedAt: number, entries: QueueEntry[]): QueueEntry | null {
  let best: QueueEntry | null = null
  for (const e of entries) {
    if (!e.dock || !e.calledAt || dockKey(e.dock) !== dockKey(dock)) continue
    const t = e.calledAt * 1000
    if (t > arrivedAt + MATCH_AFTER_MS || t < arrivedAt - MATCH_BEFORE_MS) continue
    if (!best || t > best.calledAt! * 1000) best = e
  }
  return best
}

/** Completa a chegada com motorista/AT/demora a partir da fila (sem mudar as que já casaram). */
export function attachCall(a: DockArrival, entries: QueueEntry[]): DockArrival {
  if (a.driverId) return a
  const e = matchCall(a.dock, a.arrivedAt, entries)
  if (!e) return a
  const calledAt = e.calledAt! * 1000
  return { ...a, calledAt, driverId: e.driverId, driverName: e.driverName, atId: e.atId, delaySec: Math.max(0, Math.round((a.arrivedAt - calledAt) / 1000)) }
}

// ─── Histórico em disco (uma lista por dia; fotos junto, só neste computador) ───

/** "YYYY-MM-DD" no fuso local do computador. */
export const localDay = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

export function loadArrivals(day: string): DockArrival[] {
  return diskStore.get<DockArrival[]>(arrivalsKey(day)) ?? []
}
export function saveArrivals(day: string, list: DockArrival[]) {
  diskStore.set(arrivalsKey(day), list)
}

/** Apaga histórico/fotos com mais de `retentionDays` dias. */
export function pruneArrivals(retentionDays: number, now = Date.now()) {
  const limit = localDay(now - retentionDays * 86_400_000)
  for (const f of diskStore.fileKeys(ARRIVALS_PREFIX)) {
    const m = f.match(/(\d{4}-\d{2}-\d{2})$/)
    if (m && m[1] < limit) diskStore.remove(arrivalsKey(m[1]))
  }
}

// ─── Planilha (guia camera-mesas): uma linha por chegada, legível por quem abre o Sheets ───
// A foto NÃO vai (pessoas na imagem + tamanho): fica só no computador da câmera.

export const CAMERA_TAB = 'camera-mesas'
export const CAMERA_HEADER = ['id', 'dia', 'mesa', 'motorista', 'id_motorista', 'at', 'chamado', 'chegou', 'saiu', 'demora_min', 'demora_seg', 'chamado_ms', 'chegou_ms', 'saiu_ms']

const hms = (ms?: number) => (ms ? new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '')

/** Chegadas → linhas da guia (com cabeçalho). */
export function arrivalsToRows(list: DockArrival[]): (string | number)[][] {
  return [CAMERA_HEADER, ...[...list].sort((a, b) => a.arrivedAt - b.arrivedAt).map(a => [
    a.id, localDay(a.arrivedAt), dockKey(a.dock), a.driverName ?? '', a.driverId ?? '', a.atId ?? '',
    hms(a.calledAt), hms(a.arrivedAt), hms(a.leftAt),
    a.delaySec === undefined ? '' : Math.round(a.delaySec / 6) / 10, a.delaySec ?? '',
    a.calledAt ?? '', a.arrivedAt, a.leftAt ?? '',
  ])]
}

/** Linhas da guia → chegadas (as colunas *_ms são a fonte; as de texto são só para leitura). */
export function rowsToArrivals(rows: unknown[][]): DockArrival[] {
  const num = (v: unknown) => (v === '' || v == null || isNaN(Number(v)) ? undefined : Number(v))
  const str = (v: unknown) => (v == null || v === '' ? undefined : String(v))
  const out: DockArrival[] = []
  for (const r of rows.slice(1)) {
    const arrivedAt = num(r[12])
    if (!str(r[0]) || arrivedAt === undefined) continue
    out.push({
      id: String(r[0]), dock: String(r[2] ?? ''), driverName: str(r[3]), driverId: str(r[4]), atId: str(r[5]),
      delaySec: num(r[10]), calledAt: num(r[11]), arrivedAt, leftAt: num(r[13]),
    })
  }
  return out
}

/** Junta as chegadas deste computador com as da planilha (por id). A local vence e mantém a foto; da remota vem o que faltar. */
export function mergeArrivals(local: DockArrival[], remote: DockArrival[]): DockArrival[] {
  const byId = new Map(remote.map(a => [a.id, a]))
  for (const a of local) {
    const r = byId.get(a.id)
    byId.set(a.id, r ? { ...r, ...Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined)) } as DockArrival : a)
  }
  return [...byId.values()].sort((a, b) => b.arrivedAt - a.arrivedAt)
}
