import { useMemo, useState } from 'react'
import { View } from 'react-native'
import { Btn, C, Card, Chip, Divider, Empty, H, Input, Row, Screen, SectionTitle, T, copy } from '@/components/ui'
import DayShiftBar from '@/components/DayShiftBar'
import { useAppData } from '@/lib/appData'
import type { LocalRoute } from '@/lib/noshowRouteParser'
import { routeStore } from '@/lib/routeStore'
import { queueStore } from '@/lib/queueStore'
import { fetchSpxQueue, dockKey, SITUATION_LABEL, type QueueSituation } from '@/lib/spxQueueFetcher'
import { overrideVehicle } from '@/lib/fiorinoOverride'
import { getCtPackages, classifyPackage } from '@/lib/planilhas'

// Volumosos (igual ao PC):
// 1) digita o BR e recebe rotas com Fiorino atribuída que ainda não foi carregada
// 2) rotas programadas para Fiorino que estão saindo com Passeio
// "Carregada" vem da fila do carregamento do SPX (situação "Saiu").

const fmt = (n: number, d = 0) => n.toLocaleString('pt-BR', { maximumFractionDigits: d, minimumFractionDigits: d })
const vehicleOf = (v?: string | null) => {
  const s = (v ?? '').toLowerCase()
  if (s.includes('moto')) return 'MOTO'
  if (s.includes('fiorino') || s.includes('van')) return 'FIORINO'
  if (s.includes('passeio') || s.includes('carro')) return 'PASSEIO'
  return null
}
const km = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const R = 6371, t = Math.PI / 180
  const dLa = (b.lat - a.lat) * t, dLo = (b.lon - a.lon) * t
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * t) * Math.cos(b.lat * t) * Math.sin(dLo / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

type Load = { state: 'loaded' | 'loading' | 'free' | 'unknown'; label: string }
const loadColor = (s: Load['state']) => s === 'loaded' ? C.red : s === 'loading' ? C.yellow : s === 'free' ? C.green : C.muted

export default function Volumosos() {
  const { day, shift, registry } = useAppData()
  const [queueVer, setQueueVer] = useState(0)
  const [qLoading, setQLoading] = useState(false)
  const [qErr, setQErr] = useState('')
  const [br, setBr] = useState('')

  const routes = useMemo(() => routeStore.get(day, shift) ?? [], [day, shift])
  const packages = useMemo(() => getCtPackages(day, shift), [day, shift])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const queue = useMemo(() => queueStore.get(day, shift), [day, shift, queueVer])
  const regMap = useMemo(() => new Map(registry.map(d => [d.id, d])), [registry])
  const rMap = useMemo(() => new Map(routes.map(r => [r.atId, r])), [routes])

  const refreshQueue = async () => {
    setQLoading(true); setQErr('')
    try {
      const entries = await fetchSpxQueue()
      queueStore.save(day, shift, entries, 'SPX (Volumosos)')
      setQueueVer(v => v + 1)
    } catch (e) { setQErr(e instanceof Error ? e.message : String(e)) }
    setQLoading(false)
  }

  const loadOf = useMemo(() => {
    const m = new Map<string, { s?: QueueSituation; dock?: string }>()
    for (const e of queue?.entries ?? []) if (e.atId) m.set(e.atId, { s: e.situation, dock: e.dock })
    return (atId: string): Load => {
      if (!queue) return { state: 'unknown', label: 'sem dados da fila' }
      const q = m.get(atId)
      if (!q) return { state: 'free', label: 'ainda não chegou' }
      if (q.s === 'done') return { state: 'loaded', label: 'já saiu (carregada)' }
      if (q.s === 'at-dock') return { state: 'loading', label: `carregando · ${dockKey(q.dock ?? '')}` }
      return { state: 'free', label: q.s ? SITUATION_LABEL[q.s] : 'na fila' }
    }
  }, [queue])

  const driverVehicle = (r: LocalRoute) => r.assignedDriverId ? vehicleOf(overrideVehicle(r.assignedDriverId, regMap.get(r.assignedDriverId)?.vehicleType)) : null
  const phoneOf = (id?: string | null) => (id ? (regMap.get(id)?.phoneNumber ?? '').replace(/\D/g, '') : '')

  // ── 1) BR → sugestões ──
  const pkg = useMemo(() => {
    const q = br.trim().toUpperCase()
    return q ? packages.find(p => p.tn.toUpperCase() === q) ?? null : null
  }, [br, packages])
  const suggestions = useMemo(() => {
    if (!pkg) return []
    return routes
      .filter(r => r.atId !== pkg.at && r.status === 'ATRIBUIDA' && r.assignedDriverId && driverVehicle(r) === 'FIORINO')
      .map(r => {
        const pts = packages.filter(p => p.at === r.atId && p.lat != null && p.lon != null)
        const dist = pkg.lat != null && pkg.lon != null && pts.length ? Math.min(...pts.map(p => km({ lat: pkg.lat!, lon: pkg.lon! }, { lat: p.lat!, lon: p.lon! }))) : null
        return { r, dist, load: loadOf(r.atId), sameCluster: !!pkg.cluster && r.cluster.toLowerCase().includes(pkg.cluster.toLowerCase()) }
      })
      .filter(x => x.load.state !== 'loaded')
      .sort((a, b) => (a.load.state === 'loading' ? 1 : 0) - (b.load.state === 'loading' ? 1 : 0) || (a.dist ?? 999) - (b.dist ?? 999))
  }, [pkg, routes, packages, loadOf]) // eslint-disable-line react-hooks/exhaustive-deps
  const origin = pkg ? rMap.get(pkg.at) : undefined

  // ── 2) Rotas de Fiorino saindo com Passeio ──
  const fiorinoComPasseio = useMemo(() => routes
    .filter(r => vehicleOf(r.scheduledVehicle) === 'FIORINO' && r.status === 'ATRIBUIDA' && r.assignedDriverId && driverVehicle(r) === 'PASSEIO')
    .map(r => ({ r, load: loadOf(r.atId) }))
    .sort((a, b) => (a.load.state === 'loaded' ? 1 : 0) - (b.load.state === 'loaded' ? 1 : 0) || (b.r.volume ?? 0) - (a.r.volume ?? 0)),
  [routes, loadOf]) // eslint-disable-line react-hooks/exhaustive-deps

  const loadTime = queue ? new Date(queue.importedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : null

  return (
    <Screen>
      <DayShiftBar />
      <H sub={queue ? `Carregamento lido às ${loadTime}` : 'Sem dados do carregamento'}>🧱 Volumosos</H>
      <Btn loading={qLoading} onPress={() => void refreshQueue()}>🔄 Atualizar carregamento (SPX)</Btn>
      {qErr ? <T size={12} color={C.red}>✕ {qErr}</T> : null}
      {!queue ? <T size={12} color={C.yellow}>⚠ Sem o carregamento não dá para saber quais rotas já saíram. Toque em “Atualizar carregamento (SPX)”.</T> : null}

      {/* 1) BR → onde colocar */}
      <Card style={{ gap: 10 }}>
        <T bold size={14}>Onde colocar o pacote?</T>
        <Input mono value={br} onChangeText={setBr} placeholder="Código BR (ex.: BR262059286734D)" autoCapitalize="characters" />
        {!packages.length ? <T size={12} color={C.yellow}>Sem pacotes deste turno. Importe a roteirização no app do PC (Uploads › Roteirização por Turno) e sincronize.</T> : null}
        {br.trim() && packages.length > 0 && !pkg ? <T size={12} color={C.yellow}>BR não encontrado na roteirização de {shift} · {day}.</T> : null}
        {pkg ? (
          <>
            <View style={{ backgroundColor: C.bg, borderRadius: 8, padding: 10, gap: 4 }}>
              <T size={12}><T size={12} bold mono>{pkg.tn}</T> · classe <T size={12} bold>{classifyPackage(pkg)}</T> · {pkg.dims.map(d => d ?? '—').join('×')} cm · {fmt((pkg.volumeCm3 ?? 0) / 1000, 1)} L{pkg.weightG != null ? ` · ${fmt(pkg.weightG / 1000, 1)} kg` : ''}</T>
              <Row gap={6}>
                <T size={12} color={C.sub}>Rota <T size={12} bold>{origin?.gaiola ?? '—'}</T> <T size={11} mono color={C.muted}>{pkg.at}</T> · {origin?.assignedDriverName ?? 'sem motorista'}</T>
                <Chip label={loadOf(pkg.at).label} color={loadColor(loadOf(pkg.at).state)} />
              </Row>
              <T size={11} color={C.muted}>{pkg.address} — {pkg.neighborhood}</T>
            </View>
            <SectionTitle>Rotas Fiorino não carregadas ({suggestions.length})</SectionTitle>
            {suggestions.length === 0 ? <T size={12} color={C.yellow}>Nenhuma rota com Fiorino atribuída e ainda não carregada.</T> : (
              suggestions.slice(0, 12).map((x, i) => (
                <View key={x.r.atId} style={{ gap: 4, paddingVertical: 6, borderTopWidth: i ? 1 : 0, borderTopColor: C.line }}>
                  <Row gap={8}>
                    <T size={15} bold color={i === 0 ? C.green : C.text}>{i === 0 ? '★ ' : `${i + 1} `}{x.r.gaiola ?? '—'}</T>
                    <Chip label={x.r.atId} onPress={() => void copy(x.r.atId)} />
                    <Chip label={x.load.label} color={loadColor(x.load.state)} />
                  </Row>
                  <T size={12} color={C.sub}>{x.r.cluster}{x.sameCluster ? ' · mesmo cluster' : ''}</T>
                  <Row gap={10}>
                    <T size={12} color={C.text}>{x.r.assignedDriverName ?? x.r.assignedDriverId}</T>
                    <T size={12} bold color={x.dist != null && x.dist <= 2 ? C.green : x.dist != null && x.dist <= 6 ? C.yellow : C.sub}>{x.dist != null ? `${fmt(x.dist, 1)} km` : 'sem distância'}</T>
                    <T size={12} color={C.muted}>{x.r.volume ?? '—'} L</T>
                  </Row>
                </View>
              ))
            )}
          </>
        ) : null}
      </Card>

      {/* 2) Fiorino com Passeio */}
      <Card style={{ gap: 8 }}>
        <T bold size={14}>Fiorino saindo com Passeio ({fiorinoComPasseio.length})</T>
        <T size={11} color={C.muted}>Veículo programado Fiorino, mas o motorista atribuído é de Passeio (pelo cadastro).</T>
        {fiorinoComPasseio.length > 0 ? (
          <Row gap={6}>
            <Btn small variant="outline" onPress={() => void copy(fiorinoComPasseio.map(x => x.r.atId).join('\n'))}>🧾 Copiar ATs</Btn>
            <Btn small variant="outline" onPress={() => void copy(fiorinoComPasseio.map(x => phoneOf(x.r.assignedDriverId)).filter(Boolean).join('\n'))}>📞 Copiar telefones</Btn>
          </Row>
        ) : null}
        {fiorinoComPasseio.length === 0 ? (
          <T size={12} color={routes.length ? C.green : C.muted}>{routes.length ? '✓ Nenhuma rota de Fiorino com Passeio.' : 'Nenhuma rota carregada neste turno.'}</T>
        ) : (
          fiorinoComPasseio.map(({ r, load }, i) => (
            <View key={r.atId} style={{ gap: 4, paddingVertical: 6, borderTopWidth: i ? 1 : 0, borderTopColor: C.line, opacity: load.state === 'loaded' ? 0.5 : 1 }}>
              <Row gap={8}>
                <T size={15} bold>{r.gaiola ?? '—'}</T>
                <T size={11} mono color={C.muted}>{r.atId}</T>
                <Chip label={load.label} color={loadColor(load.state)} />
              </Row>
              <Row gap={10}>
                <T size={12} color={C.sub}>{r.cluster}</T>
                <T size={12} bold color={(r.volume ?? 0) > 700 ? C.yellow : C.text}>{r.volume ?? '—'} L</T>
                {(r.gg ?? 0) > 1 ? <T size={12} color={C.yellow}>GG {r.gg}</T> : null}
              </Row>
              <T size={12} color={C.text}>{r.assignedDriverName ?? r.assignedDriverId} <T size={11} mono color={C.muted}>· {phoneOf(r.assignedDriverId) || 'sem telefone'}</T></T>
            </View>
          ))
        )}
      </Card>
      {!routes.length ? <Empty title="Sem rotas neste turno." sub="Faça a atribuição na aba 🔄 ou sincronize os dados do PC." /> : null}
      <Divider />
      <T size={11} color={C.faint} style={{ textAlign: 'center' }}>Dados da roteirização e do carregamento do turno {shift} · {day}</T>
    </Screen>
  )
}
