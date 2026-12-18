// Rotas com junção de clusters chegam como "Abadiania - z; Planalmira - z".
/** Normaliza o nome do cluster para comparar (maiúsculas, sem espaços). */
export const normCluster = (c: string) => c.trim().toUpperCase().replace(/\s+/g, '')

export const splitClusters = (cluster: string | null | undefined) => (cluster ?? '').split(';').map(c => c.trim()).filter(Boolean)

/** O motorista atende a rota se tem pelo menos um dos clusters dela ('all' exige todos) ou se tem o cluster ALL. */
export function coversCluster(driverClusters: string[] | null | undefined, routeCluster: string | null | undefined, mode: 'any' | 'all' = 'any') {
  const parts = splitClusters(routeCluster).map(normCluster)
  if (parts.length === 0 || !driverClusters?.length) return false
  const own = new Set(driverClusters.map(normCluster))
  // Cluster "ALL" = motorista disponível para qualquer região
  if (own.has('ALL')) return true
  return mode === 'all' ? parts.every(p => own.has(p)) : parts.some(p => own.has(p))
}
