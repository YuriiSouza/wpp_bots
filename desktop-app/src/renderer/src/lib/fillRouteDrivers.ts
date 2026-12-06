// Preenche o motorista de cada rota do dia/turno consultando a AT no SPX (mesma lógica do card
// "Motorista por AT" em Uploads). Usado também pela tela de Carregamento quando a roteirização
// do turno ainda não tem os motoristas.
import { routeStore } from './routeStore'
import { noShowQueueStore } from './noShowQueueStore'
import { fetchAtDetails } from './spxAtDetailFetcher'
import type { Shift } from './globalConfig'

export interface FillResult { withDriver: number; noDriver: number; failed: { atId: string; error: string }[] }

export async function fillRouteDriversFromSpx(day: string, shift: Shift, atIds?: string[], onProgress?: (done: number, total: number) => void): Promise<FillResult> {
  const routes = routeStore.get(day, shift) ?? []
  const list = atIds ?? routes.map(r => r.atId)
  const { details, failed } = await fetchAtDetails(list, onProgress)
  const current = routeStore.get(day, shift) ?? []
  const assigned = new Set<string>()
  let withDriver = 0, noDriver = 0
  const updated = current.map(r => {
    const d = details.get(r.atId)
    if (!d) return r
    if (!d.driverId) { noDriver++; return { ...r, gaiola: r.gaiola || d.cage || null } }
    withDriver++
    assigned.add(d.driverId)
    return { ...r, gaiola: r.gaiola || d.cage || null, assignedDriverId: d.driverId, assignedDriverName: d.driverName || r.assignedDriverName, status: 'ATRIBUIDA' as const }
  })
  routeStore.save(day, shift, updated)
  // Quem já tem rota sai da fila de reatribuição do turno
  noShowQueueStore.remove(shift, [...assigned])
  return { withDriver, noDriver, failed }
}
