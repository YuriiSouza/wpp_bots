// Tipo de veículo e regiões: uma fonte só para parser, atribuição e telas.

export type VehicleType = 'MOTO' | 'FIORINO' | 'VAN' | 'PASSEIO'

/** Normaliza o texto de veículo do SPX/planilha ("Moto", "FIORINO", "Carro Passeio"…). Desconhecido volta em maiúsculas; vazio → null. */
export function normalizeVehicle(v: string | null | undefined): VehicleType | string | null {
  if (!v?.trim()) return null
  const s = v.trim().toLowerCase()
  if (s.includes('moto')) return 'MOTO'
  if (s.includes('fiorino')) return 'FIORINO'
  if (s.includes('van')) return 'VAN'
  if (s.includes('passeio')) return 'PASSEIO'
  return s.toUpperCase()
}

/** Clusters do interior (hub de Anápolis): marcam a rota como interior e ficam em amarelo na contagem de candidatos. */
export const INTERIOR_CLUSTERS = new Set([
  'Abadiania - z', 'Campo Limpo', 'Gameleira de Goias', 'Goianapolis',
  'Leopoldo de Bulhões', 'Neropolis', 'Nova Veneza', 'Ouro Verde',
  'Silvania', 'Terezopolis', 'Vianópolis - z',
])
