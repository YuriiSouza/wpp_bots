import { getSpxCreds } from './spxCommon'
import { spxGet, SpxSessionError } from './spxClient'
// Busca o motorista de cada rota direto no SPX, pela AT (substitui o relatório br_assignment_task).
// Mesma chamada da tela "Assignment Task" do SPX: uma consulta por AT. O retry, a concorrência e a
// pausa antirrobô são do motor único (spxClient); aqui fica só a consulta e o mapeamento da resposta.

const DETAIL_URL = 'https://spx.shopee.com.br/spx_delivery/admin/assignment/assignment_task/detail?assignment_task_id='
// Quantas ATs em voo ao mesmo tempo. O spxClient também limita globalmente (CONCURRENCY),
// então o paralelismo efetivo é o menor dos dois; aqui serve para não encher a fila de promessas.
const IN_FLIGHT = 2

export interface AtDetail {
  atId: string
  driverId: string   // '' = AT sem motorista
  driverName: string
  cage: string
}

// Reexportado para quem trata "sessão expirada, cole cURL novo" (fonte única no spxClient).
export { SpxSessionError }

async function fetchOne(atId: string): Promise<AtDetail> {
  const data = await spxGet<{ data?: { driver_id?: number; driver_name?: string; corridor_cage?: string } }>(
    DETAIL_URL + encodeURIComponent(atId),
  )
  const d = data.data ?? {}
  return { atId, driverId: d.driver_id ? String(d.driver_id) : '', driverName: d.driver_name ?? '', cage: d.corridor_cage ?? '' }
}

/** Consulta cada AT uma vez. Para tudo se a sessão expirar; outras falhas ficam em `failed`. */
export async function fetchAtDetails(atIds: string[], onProgress?: (done: number, total: number) => void): Promise<{ details: Map<string, AtDetail>; failed: { atId: string; error: string }[] }> {
  if (!getSpxCreds()?.cookie) throw new SpxSessionError('Sessão do SPX não configurada. Cole o cURL em Atribuição › SPX.')
  const unique = [...new Set(atIds.filter(Boolean))]
  const details = new Map<string, AtDetail>()
  const failed: { atId: string; error: string }[] = []
  let next = 0, done = 0
  const worker = async (): Promise<void> => {
    while (next < unique.length) {
      const atId = unique[next++]
      try { details.set(atId, await fetchOne(atId)) }
      catch (e) { if (e instanceof SpxSessionError) throw e; failed.push({ atId, error: e instanceof Error ? e.message : String(e) }) }
      onProgress?.(++done, unique.length)
    }
  }
  await Promise.all(Array.from({ length: Math.min(IN_FLIGHT, unique.length) }, worker))
  return { details, failed }
}
