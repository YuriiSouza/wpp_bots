import { useMemo, useState } from 'react'
import { View } from 'react-native'
import { Bar, Btn, C, Card, Chip, Divider, H, Input, Row, Screen, SectionTitle, Segmented, Stat, StatRow, T, copy } from '@/components/ui'
import DayShiftBar from '@/components/DayShiftBar'
import { useAppData } from '@/lib/appData'
import { getGlobalConfig } from '@/lib/globalConfig'
import { routeStore } from '@/lib/routeStore'
import { fetchEhaBase, getEhaCache, saveEhaCache, getCtPackages, type EhaRow, type CtPackage } from '@/lib/planilhas'

// Pacotes que receberam "EHA - Não Coube no Veículo" (base atualizada a cada 4h),
// cruzados com a roteirização do turno: em qual rota/gaiola/veículo cada um está saindo agora.

const isHigh = (r: EhaRow) => /verm/i.test(r.risco) || r.count >= 2
const fmt = (n: number, d = 0) => n.toLocaleString('pt-BR', { maximumFractionDigits: d, minimumFractionDigits: d })
const vehicleOf = (v?: string | null) => {
  const s = (v ?? '').toLowerCase()
  if (s.includes('moto')) return 'MOTO'
  if (s.includes('fiorino')) return 'FIORINO'
  if (s.includes('van')) return 'VAN'
  if (s.includes('passeio') || s.includes('carro')) return 'PASSEIO'
  return s ? s.toUpperCase() : '—'
}
const since = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000)
  return m < 60 ? `há ${m} min` : m < 1440 ? `há ${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}` : `há ${Math.floor(m / 1440)} dia(s)`
}

interface Row2 extends EhaRow {
  pkg?: CtPackage
  gaiola: string | null
  vehicle: string
  routeVolume: number | null
  driver: string | null
}

export default function Eha() {
  const { day, shift } = useAppData()
  const cfg = getGlobalConfig()
  const station = cfg.ehaStation || cfg.hubName
  const [cache, setCache] = useState(() => getEhaCache())
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState('')
  const [scope, setScope] = useState<'turno' | 'fora' | 'todos'>('turno')
  const [risk, setRisk] = useState<'' | 'alto' | 'moderado'>('')
  const [q, setQ] = useState('')

  const refresh = async () => {
    setLoading(true); setErr('')
    try {
      const d = await fetchEhaBase(cfg.ehaSheetUrl, station)
      const c = { ...d, station }
      saveEhaCache(c); setCache(c)
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    setLoading(false)
  }

  const routes = useMemo(() => routeStore.get(day, shift) ?? [], [day, shift])
  const packages = useMemo(() => getCtPackages(day, shift), [day, shift])

  const rows: Row2[] = useMemo(() => {
    const pkMap = new Map(packages.map(p => [p.tn, p]))
    const rMap = new Map(routes.map(r => [r.atId, r]))
    return (cache?.rows ?? []).map(e => {
      const pkg = pkMap.get(e.tn)
      const r = pkg ? rMap.get(pkg.at) : undefined
      return {
        ...e, pkg,
        gaiola: r?.gaiola ?? pkg?.cage ?? null,
        vehicle: vehicleOf(r?.scheduledVehicle ?? pkg?.plannedVehicle),
        routeVolume: r?.volume ?? null,
        driver: r?.assignedDriverName ?? null,
      }
    }).sort((a, b) => b.count - a.count || (b.lastEha > a.lastEha ? 1 : -1))
  }, [cache, packages, routes])

  const inShift = rows.filter(r => r.pkg)
  const high = rows.filter(isHigh).length
  const base = scope === 'turno' ? inShift : scope === 'fora' ? rows.filter(r => !r.pkg) : rows
  const s = q.trim().toLowerCase()
  const shown = base.filter(r =>
    (!risk || (risk === 'alto' ? isHigh(r) : !isHigh(r))) &&
    (!s || r.tn.toLowerCase().includes(s) || (r.pkg?.at ?? '').toLowerCase().includes(s) || (r.gaiola ?? '').toLowerCase().startsWith(s) || r.lastStatusDesc.toLowerCase().includes(s) || (r.pkg?.neighborhood ?? '').toLowerCase().includes(s)))

  const byRoute = useMemo(() => {
    const m = new Map<string, { at: string; gaiola: string | null; vehicle: string; volume: number | null; driver: string | null; n: number; high: number; volL: number }>()
    for (const r of inShift) {
      const at = r.pkg!.at
      const cur = m.get(at) ?? { at, gaiola: r.gaiola, vehicle: r.vehicle, volume: r.routeVolume, driver: r.driver, n: 0, high: 0, volL: 0 }
      cur.n++; if (isHigh(r)) cur.high++
      cur.volL += (r.pkg!.volumeCm3 ?? 0) / 1000
      m.set(at, cur)
    }
    return [...m.values()].sort((a, b) => b.high - a.high || b.n - a.n)
  }, [inShift])

  const countDist = useMemo(() => {
    const m = new Map<number, number>()
    for (const r of rows) m.set(r.count, (m.get(r.count) ?? 0) + 1)
    return [...m.entries()].sort((a, b) => a[0] - b[0])
  }, [rows])
  const maxCount = Math.max(1, ...countDist.map(x => x[1]))

  return (
    <Screen>
      <DayShiftBar />
      <H sub={`${station || 'station não configurado'} · ${cache ? `base lida ${since(cache.fetchedAt)}` : 'base ainda não lida'}`}>♻ Pacotes com EHA</H>
      <Btn loading={loading} disabled={!cfg.ehaSheetUrl} onPress={() => void refresh()}>🔄 Atualizar base de EHA</Btn>
      {!cfg.ehaSheetUrl ? <T size={12} color={C.yellow}>Configure o link da planilha de EHA e o station em ⚙ Configurações › Base de EHA.</T> : null}
      {err ? <T size={12} color={C.red}>✕ {err}</T> : null}
      {!packages.length && cache ? <T size={11} color={C.yellow}>Sem pacotes do turno: importe a roteirização no PC e sincronize para cruzar com as rotas.</T> : null}

      {cache ? (
        <>
          <StatRow>
            <Stat label="EHA no hub" value={rows.length} sub={`de ${fmt(cache.totalBase)} na base`} color={C.accent} />
            <Stat label="No turno" value={inShift.length} sub="saindo de novo" color={C.blue} />
            <Stat label="Alto risco" value={high} sub="2+ EHAs" color={C.red} />
            <Stat label="Moderado" value={rows.length - high} sub="1 EHA" color={C.yellow} />
          </StatRow>

          {/* Rotas do turno com EHA */}
          <Card style={{ gap: 6 }}>
            <T bold size={13}>Rotas do turno com pacotes de EHA ({byRoute.length})</T>
            <T size={11} color={C.muted}>Confira se cabem no veículo antes de liberar — se voltarem, o risco de cancelamento sobe.</T>
            {!byRoute.length ? (
              <T size={12} color={packages.length ? C.green : C.muted}>{packages.length ? '✓ Nenhum pacote com EHA nas rotas deste turno.' : 'Sem pacotes do turno para cruzar.'}</T>
            ) : byRoute.map((r, i) => (
              <View key={r.at} style={{ gap: 3, paddingVertical: 6, borderTopWidth: i ? 1 : 0, borderTopColor: C.line }}>
                <Row gap={8}>
                  <T size={14} bold>{r.gaiola ?? '—'}</T>
                  <Chip label={r.vehicle} color={r.vehicle === 'FIORINO' ? C.yellow : r.vehicle === 'MOTO' ? C.pink : C.blue} />
                  <T size={12} bold color={C.text}>{r.n} EHA <T size={10} color={C.muted}>({fmt(r.volL, 1)} L)</T></T>
                  {r.high ? <Chip label={`${r.high} alto`} color={C.red} /> : null}
                </Row>
                <T size={11} mono color={C.muted}>{r.at} · {r.driver ?? 'sem motorista'} · vol rota {r.volume ?? '—'} L</T>
              </View>
            ))}
          </Card>

          {/* Distribuição por quantidade */}
          <Card style={{ gap: 6 }}>
            <SectionTitle>Quantas vezes já voltou</SectionTitle>
            {countDist.map(([n, v]) => (
              <Row key={n} gap={8}>
                <T size={11} bold color={n >= 2 ? C.red : C.yellow} style={{ width: 64 }}>{n} EHA{n > 1 ? 's' : ''}</T>
                <View style={{ flex: 1 }}><Bar value={(v / maxCount) * 100} color={n >= 2 ? C.red : C.yellow} /></View>
                <T size={11} bold style={{ width: 34, textAlign: 'right' }}>{v}</T>
              </Row>
            ))}
          </Card>

          {/* Lista */}
          <Card style={{ gap: 8 }}>
            <Segmented options={[{ value: 'turno', label: 'No turno' }, { value: 'fora', label: 'Fora' }, { value: 'todos', label: 'Todos' }]} value={scope} onChange={setScope} />
            <Segmented options={[{ value: '', label: 'Todos riscos' }, { value: 'alto', label: '🔴 Alto' }, { value: 'moderado', label: '🟡 Moderado' }]} value={risk} onChange={setRisk} />
            <Input value={q} onChangeText={setQ} placeholder="🔍 BR, AT, gaiola, bairro, status" />
            <Row style={{ justifyContent: 'space-between' }}>
              <T size={11} color={C.muted}>{shown.length} pacote(s)</T>
              <Btn small variant="outline" onPress={() => void copy(shown.map(r => r.tn).join('\n'))}>📋 Copiar BRs</Btn>
            </Row>
            {shown.slice(0, 200).map((r, i) => (
              <View key={r.tn} style={{ gap: 3, paddingVertical: 6, borderTopWidth: i ? 1 : 0, borderTopColor: C.line }}>
                <Row gap={8}>
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: isHigh(r) ? C.red : C.yellow }} />
                  <T size={12} mono color={C.text}>{r.tn}</T>
                  <T size={12} bold color={isHigh(r) ? C.red : C.yellow}>{r.count}×</T>
                  {r.pkg ? <Chip label={r.gaiola ?? r.pkg.at} /> : <Chip label="fora do turno" color={C.muted} />}
                </Row>
                <T size={11} color={C.muted}>{r.pkg ? `${r.vehicle} · ${r.pkg.neighborhood} · ${fmt((r.pkg.volumeCm3 ?? 0) / 1000, 1)} L` : r.lastStatusDesc}</T>
              </View>
            ))}
          </Card>
          <Divider />
          <T size={11} color={C.faint} style={{ textAlign: 'center', lineHeight: 16 }}>
            Vermelho (2+ EHAs) = alto risco de cancelamento; amarelo (1 EHA) = moderado. A planilha atualiza a cada 4h.
          </T>
        </>
      ) : null}
    </Screen>
  )
}
