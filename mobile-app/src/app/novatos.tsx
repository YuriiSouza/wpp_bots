import { useMemo, useState } from 'react'
import { View } from 'react-native'
import { Bar, Btn, C, Card, Chip, Divider, Empty, H, Input, Row, Screen, SectionTitle, Segmented, Sheet, Stat, StatRow, T, copy, fmtDate as fmtIso } from '@/components/ui'
import { useAppData } from '@/lib/appData'
import { loadRouteHistory, routeDs, type RouteRecord } from '@/lib/routeHistory'
import type { StoredDriver } from '@/lib/localStore'

// Novatos = motoristas cuja primeira rota no relatório de resultados cai no período filtrado.
// A primeira aparição do ID é tratada como a primeira vez que ele rodou. (igual ao PC)

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const monthLabel = (ym: string) => `${MONTHS[parseInt(ym.slice(5, 7), 10) - 1]}/${ym.slice(2, 4)}`
const fmtD = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`
const pct = (v: number | null, digits = 1) => (v === null ? '—' : `${(v * 100).toFixed(digits)}%`)
const dsCol = (v: number | null) => (v === null ? C.muted : v >= 0.95 ? C.green : C.red)
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
const SHIFT_COLOR: Record<string, string> = { AM: '#fbbf24', PM1: '#60a5fa', PM2: '#a78bfa' }
const shiftColor = (s: string) => SHIFT_COLOR[s] ?? C.sub

interface Novato {
  driverId: string; name: string; vehicle: string; firstDate: string; firstShift: string; firstCluster: string
  routes: RouteRecord[]; ds: number | null; dsFirst: number | null; dsLast: number | null; active: boolean; daysSinceLast: number
}

export default function Novatos() {
  const { registry } = useAppData()
  const all = useMemo(() => loadRouteHistory(), [])
  const months = useMemo(() => [...new Set(all.map(r => r.date.slice(0, 7)))].filter(m => m.length === 7).sort(), [all])
  const reportStart = all.reduce((m, r) => (r.date && r.date < m ? r.date : m), '9999')
  const reportEnd = all.reduce((m, r) => (r.date > m ? r.date : m), '')

  const [from, setFrom] = useState(() => (months[1] ? `${months[1]}-01` : reportStart.length === 10 ? reportStart : ''))
  const [to, setTo] = useState(() => reportEnd)
  const [shiftSel, setShiftSel] = useState('')
  const [sort, setSort] = useState<'first' | 'ds' | 'routes'>('first')
  const [search, setSearch] = useState('')
  const [shown, setShown] = useState(40)
  const [detail, setDetail] = useState<Novato | null>(null)
  const [copied, setCopied] = useState(false)

  const shifts = useMemo(() => [...new Set(all.map(r => r.shift).filter(Boolean))].sort(), [all])
  const regMap = useMemo(() => new Map(registry.map(d => [d.id, d])), [registry])

  const byDriver = useMemo(() => {
    const m = new Map<string, RouteRecord[]>()
    for (const r of all) { if (!m.has(r.driverId)) m.set(r.driverId, []); m.get(r.driverId)!.push(r) }
    for (const l of m.values()) l.sort((a, b) => a.date.localeCompare(b.date) || a.shift.localeCompare(b.shift))
    return m
  }, [all])

  const novatos = useMemo((): Novato[] => {
    const endMs = reportEnd ? Date.parse(reportEnd) : 0
    const out: Novato[] = []
    for (const [driverId, routes] of byDriver) {
      const first = routes[0]
      if (!from || first.date < from || first.date > to) continue
      if (shiftSel && first.shift !== shiftSel) continue
      const ds = routes.map(routeDs).filter((v): v is number => v !== null)
      const last = routes[routes.length - 1]
      const daysSinceLast = Math.round((endMs - Date.parse(last.date)) / 86400000)
      const reg = regMap.get(driverId)
      out.push({
        driverId, name: reg?.name || driverId, vehicle: reg?.vehicleType || first.vehicle || '—',
        firstDate: first.date, firstShift: first.shift, firstCluster: first.cluster, routes,
        ds: avg(ds), dsFirst: avg(ds.slice(0, 5)), dsLast: ds.length > 5 ? avg(ds.slice(-5)) : null,
        active: daysSinceLast <= 14, daysSinceLast,
      })
    }
    return out
  }, [byDriver, from, to, shiftSel, regMap, reportEnd])

  const byWeek = from && to ? (Date.parse(to) - Date.parse(from)) / 86400000 <= 62 : false
  const bucketOf = (d: string) => {
    if (!byWeek) return d.slice(0, 7)
    const dt = new Date(`${d}T12:00:00`)
    dt.setDate(dt.getDate() - ((dt.getDay() + 6) % 7))
    return dt.toISOString().slice(0, 10)
  }
  const bucketLabel = (k: string) => (k.length === 7 ? monthLabel(k) : `sem ${fmtD(k)}`)
  const perMonth = useMemo(() => {
    const keys: string[] = []
    if (from && to) {
      const dt = new Date(`${from}T12:00:00`)
      while (dt.toISOString().slice(0, 10) <= to) {
        const k = bucketOf(dt.toISOString().slice(0, 10))
        if (!keys.includes(k)) keys.push(k)
        dt.setDate(dt.getDate() + (byWeek ? 7 : 28))
      }
      const kt = bucketOf(to); if (!keys.includes(kt)) keys.push(kt)
    }
    return keys.map(m => {
      const counts: Record<string, number> = {}
      for (const n of novatos) if (bucketOf(n.firstDate) === m) counts[n.firstShift] = (counts[n.firstShift] ?? 0) + 1
      return { m, counts, total: Object.values(counts).reduce((a, b) => a + b, 0) }
    })
  }, [novatos, from, to, byWeek]) // eslint-disable-line react-hooks/exhaustive-deps
  const maxMonth = Math.max(1, ...perMonth.map(p => p.total))

  const curve = useMemo(() => {
    const N = 15
    const sums = Array.from({ length: N }, () => ({ s: 0, n: 0 }))
    for (const nv of novatos) nv.routes.slice(0, N).forEach((r, i) => { const v = routeDs(r); if (v !== null) { sums[i].s += v; sums[i].n++ } })
    const novIds = new Set(novatos.map(n => n.driverId))
    const vet = all.filter(r => !novIds.has(r.driverId) && r.date >= from && r.date <= to).map(routeDs).filter((v): v is number => v !== null)
    return { points: sums.map((x, i) => ({ i: i + 1, v: x.n >= 2 ? x.s / x.n : null, n: x.n })), veteran: avg(vet) }
  }, [novatos, all, from, to])

  const nq = search.trim().normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  const matches = (n: Novato) => !nq || n.driverId.includes(nq) || n.name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().includes(nq) || n.firstCluster.toLowerCase().includes(nq)
  const sorted = novatos.filter(matches).sort((a, b) =>
    sort === 'ds' ? (b.ds ?? -1) - (a.ds ?? -1) : sort === 'routes' ? b.routes.length - a.routes.length : b.firstDate.localeCompare(a.firstDate))

  const dsAll = avg(novatos.flatMap(n => n.routes.map(routeDs).filter((v): v is number => v !== null)))
  const active = novatos.filter(n => n.active).length
  const onTarget = novatos.filter(n => n.ds !== null && n.ds >= 0.95).length
  const improving = novatos.filter(n => n.dsFirst !== null && n.dsLast !== null && n.dsLast > n.dsFirst + 0.01).length
  const withTrend = novatos.filter(n => n.dsFirst !== null && n.dsLast !== null).length

  const setPreset = (v: number | 'month' | 'all') => {
    if (v === 'all') { setFrom(months[1] ? `${months[1]}-01` : reportStart); setTo(reportEnd); return }
    if (v === 'month') { setFrom(`${reportEnd.slice(0, 7)}-01`); setTo(reportEnd); return }
    const d = new Date(`${reportEnd}T12:00:00`); d.setDate(d.getDate() + v)
    setFrom(d.toISOString().slice(0, 10)); setTo(reportEnd)
  }

  const copySummary = async () => {
    const L = [
      `🆕 Novatos que começaram a rodar — ${fmtIso(from)} a ${fmtIso(to)}${shiftSel ? ` · turno ${shiftSel}` : ''}`, '',
      `* Novatos: ${novatos.length} (${active} rodaram nos últimos 14 dias)`,
      `* DS médio dos novatos: ${pct(dsAll)} · veteranos no mesmo período: ${pct(curve.veteran)}`,
      `* Novatos com DS ≥ 95%: ${onTarget} de ${novatos.length}`,
      ...(withTrend ? [`* Melhoraram o DS (5 primeiras × 5 últimas rotas): ${improving} de ${withTrend}`] : []), '',
      byWeek ? 'Por semana:' : 'Por mês:',
      ...perMonth.map(p => `- ${bucketLabel(p.m)}: ${p.total}${Object.keys(p.counts).length ? ` (${Object.entries(p.counts).map(([s, n]) => `${s} ${n}`).join(' · ')})` : ''}`),
    ]
    await copy(L.join('\n')); setCopied(true); setTimeout(() => setCopied(false), 2000)
  }

  if (all.length === 0) {
    return (
      <Screen>
        <Empty title="Sem histórico de rotas." sub="Importe o relatório de resultados (rotas) no app do PC e sincronize. A 1ª vez que o ID do motorista aparece é tratada como a 1ª rota dele." action={{ label: '☁ Ir para Dados', href: '/dados' }} />
      </Screen>
    )
  }

  return (
    <Screen>
      <H sub={`Dados de ${fmtIso(reportStart)} a ${fmtIso(reportEnd)}`}>🆕 Novatos</H>

      <Card style={{ gap: 10 }}>
        <SectionTitle right={<Btn small variant="ghost" onPress={() => void copySummary()}>{copied ? '✓ Copiado' : '📋 Resumo'}</Btn>}>Período</SectionTitle>
        <Segmented
          options={[{ value: '30', label: '30 dias' }, { value: '60', label: '60 dias' }, { value: '90', label: '90 dias' }, { value: 'month', label: 'Este mês' }, { value: 'all', label: 'Tudo' }]}
          value="" onChange={(v) => setPreset(v === 'month' || v === 'all' ? v : -Number(v))} />
        <T size={11} color={C.muted}>De {fmtIso(from)} até {fmtIso(to)}</T>
        <Segmented options={[{ value: '', label: 'Todos turnos' }, ...shifts.map(s => ({ value: s, label: s }))]} value={shiftSel} onChange={setShiftSel} colors={{ '': C.blue, ...Object.fromEntries(shifts.map(s => [s, shiftColor(s)])) }} />
        {from && months[0] && from.slice(0, 7) === months[0] ? <T size={11} color={C.yellow}>⚠ {monthLabel(months[0])} é o 1º mês dos dados: quem aparece nele pode já rodar antes.</T> : null}
      </Card>

      <StatRow>
        <Stat label="Novatos" value={novatos.length} sub={`${(novatos.length / Math.max(1, perMonth.length)).toFixed(1)}/${byWeek ? 'sem' : 'mês'}`} color={C.blue} />
        <Stat label="Seguem rodando" value={`${active}/${novatos.length}`} sub="últimos 14 dias" color={novatos.length && active / novatos.length >= 0.6 ? C.green : C.yellow} />
        <Stat label="DS dos novatos" value={pct(dsAll)} sub={`veteranos ${pct(curve.veteran)}`} color={dsCol(dsAll)} />
        <Stat label="Na meta ≥95%" value={`${onTarget}/${novatos.length}`} color={C.green} />
      </StatRow>

      {/* Por período */}
      <Card style={{ gap: 8 }}>
        <T bold size={13}>Começaram a rodar por {byWeek ? 'semana' : 'mês'}</T>
        {perMonth.map(p => (
          <Row key={p.m} gap={8}>
            <T size={11} color={C.sub} style={{ width: 58 }}>{bucketLabel(p.m)}</T>
            <View style={{ flex: 1 }}><Bar value={(p.total / maxMonth) * 100} color={C.accent} /></View>
            <T size={11} bold style={{ width: 28, textAlign: 'right' }}>{p.total}</T>
          </Row>
        ))}
        <Row gap={12}>
          {shifts.map(s => <T key={s} size={11} color={C.sub}>● <T size={11} color={shiftColor(s)} bold>{s}</T> {novatos.filter(n => n.firstShift === s).length}</T>)}
        </Row>
      </Card>

      {/* Curva de aprendizado */}
      <Card style={{ gap: 6 }}>
        <T bold size={13}>Curva de aprendizado</T>
        <T size={11} color={C.muted}>DS médio na 1ª, 2ª, 3ª… rota · veteranos {pct(curve.veteran)}</T>
        {curve.points.filter(p => p.v !== null).length < 2 ? <T size={12} color={C.muted}>Poucos dados para a curva.</T> : (
          curve.points.filter(p => p.v !== null).map(p => (
            <Row key={p.i} gap={8}>
              <T size={11} color={C.sub} style={{ width: 40 }}>{p.i}ª rota</T>
              <View style={{ flex: 1 }}><Bar value={((p.v! - 0.75) / 0.25) * 100} color={dsCol(p.v)} /></View>
              <T size={11} bold color={dsCol(p.v)} style={{ width: 50, textAlign: 'right' }}>{pct(p.v)}</T>
            </Row>
          ))
        )}
      </Card>

      {/* Lista */}
      <Card style={{ gap: 8 }}>
        <T bold size={13}>Quem são os novatos ({nq ? `${sorted.length} de ${novatos.length}` : novatos.length})</T>
        <Input value={search} onChangeText={setSearch} placeholder="🔍 Nome, ID ou cluster" />
        <Segmented options={[{ value: 'first', label: 'Recentes' }, { value: 'ds', label: 'Maior DS' }, { value: 'routes', label: 'Mais rotas' }]} value={sort} onChange={setSort} />
        {novatos.length === 0 ? <T size={12} color={C.muted}>Nenhum novato no período filtrado.</T> : sorted.slice(0, shown).map((n, i) => {
          const delta = n.dsFirst !== null && n.dsLast !== null ? n.dsLast - n.dsFirst : null
          return (
            <View key={n.driverId} style={{ gap: 3, paddingVertical: 7, borderTopWidth: i ? 1 : 0, borderTopColor: C.line }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <View style={{ flex: 1 }}>
                  <T size={13} bold>{n.name}</T>
                  <T size={10} mono color={C.muted}>{n.driverId} · {n.vehicle}</T>
                </View>
                <Chip label="ficha ›" onPress={() => setDetail(n)} color={C.accent} />
              </Row>
              <Row gap={10}>
                <T size={11} color={shiftColor(n.firstShift)} bold>{n.firstShift || '—'}</T>
                <T size={11} mono color={C.sub}>1ª {fmtD(n.firstDate)}</T>
                <T size={11} color={C.text}>{n.routes.length} rotas</T>
                <T size={12} bold color={dsCol(n.ds)}>DS {pct(n.ds, 0)}</T>
                {delta !== null ? <T size={11} color={delta > 0.01 ? C.green : delta < -0.01 ? C.red : C.muted}>{delta > 0.01 ? '▲' : delta < -0.01 ? '▼' : '='}</T> : null}
                {n.active ? <T size={11} color={C.green}>● rodando</T> : <T size={11} color={C.yellow}>parado {n.daysSinceLast}d</T>}
              </Row>
            </View>
          )
        })}
        {sorted.length > shown ? <Btn variant="outline" onPress={() => setShown(v => v + 60)}>Mostrar mais ({sorted.length - shown})</Btn> : null}
      </Card>

      <NovatoSheet n={detail} reg={detail ? regMap.get(detail.driverId) : undefined} vetDs={curve.veteran} reportEnd={reportEnd} onClose={() => setDetail(null)} />
    </Screen>
  )
}

function NovatoSheet({ n, reg, vetDs, reportEnd, onClose }: { n: Novato | null; reg?: StoredDriver; vetDs: number | null; reportEnd: string; onClose: () => void }) {
  if (!n) return null
  const vals = n.routes.map(routeDs)
  const ds = vals.filter((v): v is number => v !== null)
  const daysIn = Math.round((Date.parse(reportEnd) - Date.parse(n.firstDate)) / 86400000) + 1
  const weeks = Math.max(1, daysIn / 7)
  const onTarget = ds.filter(v => v >= 0.95).length
  const firstHit = vals.findIndex(v => v !== null && v >= 0.95)
  let streakAt: number | null = null
  for (let i = 2; i < vals.length; i++) if ([vals[i - 2], vals[i - 1], vals[i]].every(v => v !== null && v >= 0.95)) { streakAt = i + 1; break }

  const group = (key: (r: RouteRecord) => string) => {
    const m = new Map<string, number[]>()
    for (const r of n.routes) { const k = key(r) || '—'; if (!m.has(k)) m.set(k, []); const v = routeDs(r); m.get(k)!.push(v ?? NaN) }
    return [...m.entries()].map(([k, l]) => ({ k, n: l.length, ds: avg(l.filter(v => !isNaN(v))) })).sort((a, b) => b.n - a.n)
  }

  const spark = vals.slice(-24)
  return (
    <Sheet open={!!n} onClose={onClose} title={n.name}>
      <T size={12} color={C.sub}><T size={12} mono color={C.muted}>{n.driverId}</T> · {n.vehicle}{reg?.phoneNumber ? ` · ${reg.phoneNumber}` : ''}</T>
      <Row gap={6}>
        <Chip label={`1ª rota ${fmtD(n.firstDate)} · ${n.firstShift}`} color={C.blue} />
        <Chip label={`${daysIn} dias`} />
        {n.active ? <Chip label="● rodando" color={C.green} /> : <Chip label={`parado ${n.daysSinceLast}d`} color={C.yellow} />}
      </Row>
      <StatRow>
        <Stat label="Rotas" value={n.routes.length} sub={`${(n.routes.length / weeks).toFixed(1)}/sem`} />
        <Stat label="DS geral" value={pct(n.ds)} color={dsCol(n.ds)} sub={`veteranos ${pct(vetDs)}`} />
        <Stat label="Início→agora" value={n.dsLast !== null ? `${pct(n.dsFirst, 0)}→${pct(n.dsLast, 0)}` : pct(n.dsFirst)} color={n.dsLast !== null && n.dsFirst !== null ? (n.dsLast > n.dsFirst + 0.01 ? C.green : n.dsLast < n.dsFirst - 0.01 ? C.red : C.text) : C.text} />
        <Stat label="Na meta" value={`${onTarget}/${ds.length}`} sub="DS ≥ 95%" />
      </StatRow>
      <Card style={{ gap: 6 }}>
        <T size={12} bold>DS rota a rota (últimas {spark.length})</T>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: 46 }}>
          {spark.map((v, i) => (
            <View key={i} style={{ flex: 1, height: v === null ? 3 : `${Math.max(10, ((v - 0.75) / 0.25) * 100)}%`, backgroundColor: v === null ? C.line : dsCol(v), borderRadius: 1 }} />
          ))}
        </View>
      </Card>
      <Row gap={8}>
        <Chip label={`🎯 1ª na meta: ${firstHit >= 0 ? `${firstHit + 1}ª rota` : 'ainda não'}`} color={firstHit >= 0 ? C.green : C.yellow} />
        <Chip label={`📈 3 seguidas: ${streakAt ? `a partir da ${streakAt}ª` : 'ainda não'}`} color={streakAt ? C.green : C.yellow} />
      </Row>
      {([['Por turno', group(r => r.shift)], ['Por cluster', group(r => r.cluster)], ['Por veículo', group(r => r.vehicle)]] as const).map(([title, rows]) => (
        <Card key={title} style={{ gap: 4 }}>
          <T size={11} bold color={C.sub} style={{ textTransform: 'uppercase' }}>{title}</T>
          {rows.slice(0, 6).map(r => (
            <Row key={r.k} style={{ justifyContent: 'space-between' }}>
              <T size={12} color={C.text} numberOfLines={1} style={{ flex: 1 }}>{r.k}</T>
              <T size={11} color={C.muted}>{r.n}x</T>
              <T size={12} bold color={dsCol(r.ds)} style={{ width: 52, textAlign: 'right' }}>{pct(r.ds)}</T>
            </Row>
          ))}
        </Card>
      ))}
      <Divider />
      <T size={11} bold color={C.sub}>Todas as rotas ({n.routes.length})</T>
      {n.routes.map((r, i) => (
        <Row key={i} style={{ justifyContent: 'space-between', paddingVertical: 3 }}>
          <T size={11} color={C.muted} style={{ width: 24 }}>{i + 1}</T>
          <T size={11} mono color={C.sub} style={{ width: 46 }}>{fmtD(r.date)}</T>
          <T size={11} color={shiftColor(r.shift)} bold style={{ width: 36 }}>{r.shift}</T>
          <T size={11} color={C.sub} numberOfLines={1} style={{ flex: 1 }}>{r.cluster}</T>
          <T size={11} color={r.sameDay === false ? C.red : C.muted} style={{ width: 28 }}>{r.sameDay === false ? '≠dia' : ''}</T>
          <T size={12} bold color={dsCol(routeDs(r))} style={{ width: 48, textAlign: 'right' }}>{pct(routeDs(r))}</T>
        </Row>
      ))}
    </Sheet>
  )
}
