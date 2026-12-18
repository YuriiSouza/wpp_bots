// Câmera das mesas: vídeo ao vivo da webcam com os veículos detectados (retângulos) e as vagas desenhadas por cima.
// Quando um veículo para numa vaga, registra a chegada, casa com a chamada do SPX para aquela mesa
// e guarda a demora (chegada − chamada) com uma foto, para conversar com o motorista depois.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { QueueEntry } from '../../lib/queueListParser'
import { dockKey } from '../../lib/spxQueueFetcher'
import {
  attachCall, getCameraConfig, loadArrivals, localDay, pruneArrivals, saveArrivals, saveCameraConfig, stepBays,
  type Bay, type BayState, type CameraConfig, type DockArrival, type NormBox,
} from '../../lib/dockCamera'
import { detectObjects, loadDetector } from '../../lib/vehicleDetector'
import { PERSON_LABEL } from '../../lib/yolox'
import { syncCameraArrivals } from '../../lib/sheetsSync'

/** Intervalo entre detecções (ms): ~2 por segundo basta para veículo manobrando e não pesa o computador. */
const DETECT_INTERVAL_MS = 500
/** Atualiza a fila do SPX enquanto a câmera roda (ms), para saber quem foi chamado para cada mesa. */
const QUEUE_REFRESH_MS = 45_000
/** Chegada sem chamada correspondente continua tentando casar por este tempo (ms) — a fila chega com atraso. */
const REMATCH_WINDOW_MS = 30 * 60_000
/** Mesas do hub que podem ter vaga na câmera: Mesa 1 a Mesa 14. */
const DOCK_OPTIONS = Array.from({ length: 14 }, (_, i) => `Mesa ${i + 1}`)
/** Envio/leitura da guia camera-mesas na planilha (ms): outros computadores acompanham com até 1 min de atraso. */
const SHEETS_SYNC_MS = 60_000
/** Largura da foto guardada (px). */
const SNAPSHOT_WIDTH = 480

const fmtTime = (ms?: number) => (ms ? new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—')
const fmtDelay = (s?: number) => (s === undefined ? '—' : `${Math.floor(s / 60)}min ${String(s % 60).padStart(2, '0')}s`)

const PERSON_COLOR = '#fb923c'
const STATE_COLOR: Record<BayState['kind'], string> = { free: '#64748b', arriving: '#fbbf24', occupied: '#4ade80', leaving: '#fbbf24' }

export default function CameraView({ entries, onRefresh }: { entries: QueueEntry[]; onRefresh: () => Promise<void> }) {
  const [cfg, setCfgState] = useState<CameraConfig>(getCameraConfig)
  const setCfg = (c: CameraConfig) => { setCfgState(c); saveCameraConfig(c) }
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [running, setRunning] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [boxes, setBoxes] = useState<NormBox[]>([])
  const [bayStates, setBayStates] = useState<Record<string, BayState>>({})
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const [today, setToday] = useState(() => localDay(Date.now()))
  const [arrivals, setArrivals] = useState<DockArrival[]>(() => loadArrivals(localDay(Date.now())))
  const [photo, setPhoto] = useState<DockArrival | null>(null)
  const [sheetSync, setSheetSync] = useState<{ at: number | null; error: string | null }>({ at: null, error: null })

  const videoRef = useRef<HTMLVideoElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const statesRef = useRef<Record<string, BayState>>({})
  const cfgRef = useRef(cfg); cfgRef.current = cfg
  const entriesRef = useRef(entries); entriesRef.current = entries
  const refreshRef = useRef(onRefresh); refreshRef.current = onRefresh

  useEffect(() => { pruneArrivals(cfg.retentionDays) }, [cfg.retentionDays])
  useEffect(() => {
    navigator.mediaDevices?.enumerateDevices().then(d => setDevices(d.filter(x => x.kind === 'videoinput'))).catch(() => setDevices([]))
  }, [running])

  // Grava a lista do dia (imutável: sempre uma lista nova)
  const updateArrivals = (fn: (list: DockArrival[]) => DockArrival[]) => {
    const day = localDay(Date.now())
    const base = day === today ? arrivals : loadArrivals(day)
    const next = fn(base)
    saveArrivals(day, next)
    if (day !== today) setToday(day)
    setArrivals(next)
    return next
  }
  const updateRef = useRef(updateArrivals); updateRef.current = updateArrivals

  // Quando a fila do SPX muda, tenta casar as chegadas recentes que ainda estão sem motorista
  useEffect(() => {
    const now = Date.now()
    if (!arrivals.some(a => !a.driverId && now - a.arrivedAt < REMATCH_WINDOW_MS)) return
    updateRef.current(list => list.map(a => (!a.driverId && now - a.arrivedAt < REMATCH_WINDOW_MS ? attachCall(a, entries) : a)))
  }, [entries]) // eslint-disable-line react-hooks/exhaustive-deps -- só reage à fila nova

  const snapshot = (): string | undefined => {
    const v = videoRef.current
    if (!v?.videoWidth) return undefined
    const c = document.createElement('canvas')
    c.width = SNAPSHOT_WIDTH; c.height = Math.round(v.videoHeight * SNAPSHOT_WIDTH / v.videoWidth)
    c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height)
    return c.toDataURL('image/jpeg', 0.6)
  }

  const stop = () => {
    streamRef.current?.getTracks().forEach(t => t.stop())
    streamRef.current = null
    setRunning(false)
    setBoxes([])
  }

  const start = async () => {
    setStatus('Abrindo a câmera…')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { ...(cfg.deviceId ? { deviceId: { exact: cfg.deviceId } } : {}), width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      })
      streamRef.current = stream
      if (videoRef.current) { videoRef.current.srcObject = stream; await videoRef.current.play() }
      setStatus('Carregando o detector de veículos…')
      await loadDetector()
      setStatus(null)
      setRunning(true)
    } catch (e) {
      stop()
      setStatus(`Não foi possível iniciar: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  // Laço de detecção
  useEffect(() => {
    if (!running) return
    let alive = true
    const tick = async () => {
      if (!alive) return
      const v = videoRef.current
      try {
        if (v && v.readyState >= 2) {
          const found = await detectObjects(v, cfgRef.current.minScore, cfgRef.current.showPeople)
          if (!alive) return
          const now = Date.now()
          const vehicles = found.filter(b => b.label !== PERSON_LABEL) // pessoa não ocupa vaga
          const r = stepBays(statesRef.current, cfgRef.current.bays, vehicles, now, cfgRef.current, () => crypto.randomUUID())
          statesRef.current = r.states
          for (const ev of r.events) {
            if (ev.type === 'arrived') {
              const st = r.states[ev.bay.id]
              const id = st.kind === 'occupied' ? st.arrivalId : crypto.randomUUID()
              const a = attachCall({ id, dock: ev.bay.dock, arrivedAt: ev.at, snapshot: snapshot() }, entriesRef.current)
              updateRef.current(list => [a, ...list])
              if (!a.driverId) void refreshRef.current() // pode ser chamada que a fila salva ainda não tem
            } else {
              updateRef.current(list => list.map(a => (a.id === ev.arrivalId ? { ...a, leftAt: ev.at } : a)))
            }
          }
          setBoxes(found)
          setBayStates(r.states)
        }
      } catch (e) {
        setStatus(`Erro na detecção: ${e instanceof Error ? e.message : String(e)}`)
      }
      if (alive) setTimeout(() => void tick(), DETECT_INTERVAL_MS)
    }
    void tick()
    const q = setInterval(() => { void refreshRef.current() }, QUEUE_REFRESH_MS)
    return () => { alive = false; clearInterval(q) }
  }, [running])

  useEffect(() => () => { streamRef.current?.getTracks().forEach(t => t.stop()) }, [])

  // Planilha a cada minuto: quem roda a câmera envia; os outros computadores leem para acompanhar
  useEffect(() => {
    let alive = true
    const run = async () => {
      try {
        const day = localDay(Date.now())
        const local = loadArrivals(day)
        const merged = await syncCameraArrivals(local, running, cfgRef.current.retentionDays)
        if (!alive) return
        const todayList = merged.filter(a => localDay(a.arrivedAt) === day)
        if (JSON.stringify(todayList) !== JSON.stringify(local)) { saveArrivals(day, todayList); setArrivals(todayList); setToday(day) }
        setSheetSync({ at: Date.now(), error: null })
      } catch (e) {
        if (alive) setSheetSync(s => ({ ...s, error: e instanceof Error ? e.message : String(e) }))
      }
    }
    void run()
    const t = setInterval(() => void run(), SHEETS_SYNC_MS)
    return () => { alive = false; clearInterval(t) }
  }, [running])

  // Desenho: vagas + retângulos dos veículos + vaga sendo desenhada
  useEffect(() => {
    const c = overlayRef.current, v = videoRef.current
    if (!c || !v) return
    const W = c.width = v.clientWidth, H = c.height = v.clientHeight
    const g = c.getContext('2d')!
    g.clearRect(0, 0, W, H)
    g.lineWidth = 2
    g.font = 'bold 13px system-ui'
    for (const bay of cfg.bays) {
      const st = bayStates[bay.id]?.kind ?? 'free'
      const col = STATE_COLOR[st]
      g.strokeStyle = col; g.setLineDash([6, 4])
      g.strokeRect(bay.x * W, bay.y * H, bay.w * W, bay.h * H)
      g.setLineDash([])
      g.fillStyle = col
      g.fillText(dockKey(bay.dock), bay.x * W + 4, bay.y * H + 16)
    }
    for (const b of boxes) {
      const col = b.label === PERSON_LABEL ? PERSON_COLOR : '#38bdf8'
      g.strokeStyle = col
      g.strokeRect(b.x * W, b.y * H, b.w * W, b.h * H)
      const label = `${b.label} ${Math.round(b.score * 100)}%`
      const tw = g.measureText(label).width + 8
      g.fillStyle = col
      g.fillRect(b.x * W, b.y * H - 18, tw, 18)
      g.fillStyle = '#0f1117'
      g.fillText(label, b.x * W + 4, b.y * H - 5)
    }
    if (draft) {
      g.strokeStyle = '#a78bfa'
      g.strokeRect(Math.min(draft.x0, draft.x1) * W, Math.min(draft.y0, draft.y1) * H, Math.abs(draft.x1 - draft.x0) * W, Math.abs(draft.y1 - draft.y0) * H)
    }
  }, [boxes, bayStates, cfg.bays, draft, running])

  // Edição das vagas: arrastar sobre o vídeo
  const rel = (e: React.MouseEvent) => {
    const r = overlayRef.current!.getBoundingClientRect()
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }
  }
  const onDown = (e: React.MouseEvent) => { if (!editing) return; const p = rel(e); setDraft({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }) }
  const onMove = (e: React.MouseEvent) => { if (!draft) return; const p = rel(e); setDraft({ ...draft, x1: p.x, y1: p.y }) }
  const onUp = () => {
    if (!draft) return
    const x = Math.min(draft.x0, draft.x1), y = Math.min(draft.y0, draft.y1), w = Math.abs(draft.x1 - draft.x0), h = Math.abs(draft.y1 - draft.y0)
    setDraft(null)
    if (w < 0.02 || h < 0.02) return // clique sem arrastar
    const used = new Set(cfg.bays.map(b => dockKey(b.dock)))
    const dock = DOCK_OPTIONS.find(d => !used.has(d)) ?? DOCK_OPTIONS[0]
    const bay: Bay = { id: crypto.randomUUID(), dock, x, y, w, h }
    setCfg({ ...cfg, bays: [...cfg.bays, bay] })
  }

  const stats = useMemo(() => {
    const withDelay = arrivals.filter(a => a.delaySec !== undefined)
    const late = withDelay.filter(a => a.delaySec! >= cfg.lateMin * 60)
    const avg = withDelay.length ? Math.round(withDelay.reduce((s, a) => s + a.delaySec!, 0) / withDelay.length) : undefined
    return { total: arrivals.length, matched: withDelay.length, late: late.length, avg }
  }, [arrivals, cfg.lateMin])

  const btn = (bg: string): React.CSSProperties => ({ padding: '6px 12px', fontSize: 12, fontWeight: 600, borderRadius: 6, border: 'none', background: bg, color: '#fff', cursor: 'pointer' })
  const field: React.CSSProperties = { background: '#0f1117', border: '1px solid #2d3048', borderRadius: 6, color: '#e2e8f0', fontSize: 12, padding: '4px 6px' }

  return (
    <div style={{ flex: 1, overflow: 'auto', padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Controles */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <select value={cfg.deviceId} onChange={e => setCfg({ ...cfg, deviceId: e.target.value })} disabled={running} style={field}>
          <option value="">Câmera padrão</option>
          {devices.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Câmera ${i + 1}`}</option>)}
        </select>
        {running ? <button style={btn('#dc2626')} onClick={stop}>⏹ Parar</button> : <button style={btn('#7c3aed')} onClick={() => void start()}>▶ Iniciar câmera</button>}
        <button style={btn(editing ? '#16a34a' : '#334155')} onClick={() => setEditing(!editing)}>{editing ? '✓ Concluir vagas' : '✏ Editar vagas'}</button>
        <label style={{ fontSize: 12, color: '#8892a4' }}>Confiança mín. <input type="number" min={10} max={90} step={5} value={Math.round(cfg.minScore * 100)} onChange={e => setCfg({ ...cfg, minScore: Number(e.target.value) / 100 })} style={{ ...field, width: 52 }} />%</label>
        <label style={{ fontSize: 12, color: '#8892a4' }}>Parado por <input type="number" min={1} max={60} value={cfg.dwellSec} onChange={e => setCfg({ ...cfg, dwellSec: Number(e.target.value) })} style={{ ...field, width: 44 }} />s</label>
        <label style={{ fontSize: 12, color: '#8892a4' }}>Atraso a partir de <input type="number" min={1} max={120} value={cfg.lateMin} onChange={e => setCfg({ ...cfg, lateMin: Number(e.target.value) })} style={{ ...field, width: 44 }} />min</label>
        <label style={{ fontSize: 12, color: '#8892a4', display: 'flex', alignItems: 'center', gap: 4 }}><input type="checkbox" checked={cfg.showPeople} onChange={e => setCfg({ ...cfg, showPeople: e.target.checked })} />Mostrar pessoas</label>
        <label style={{ fontSize: 12, color: '#8892a4' }}>Guardar <input type="number" min={1} max={365} value={cfg.retentionDays} onChange={e => setCfg({ ...cfg, retentionDays: Number(e.target.value) })} style={{ ...field, width: 52 }} />dias</label>
      </div>
      <p style={{ margin: 0, fontSize: 11, color: sheetSync.error ? '#f87171' : '#64748b' }}>
        {sheetSync.error ? `Planilha: ${sheetSync.error}` : sheetSync.at ? `Planilha (guia camera-mesas) ${running ? 'enviada' : 'lida'} às ${fmtTime(sheetSync.at)} · a cada 1 min${running ? '' : ' — câmera parada: mostrando o que outros computadores enviaram'}` : 'Planilha: conectando…'}
      </p>
      {status && <p style={{ margin: 0, fontSize: 12, color: status.startsWith('Erro') || status.startsWith('Não') ? '#f87171' : '#fbbf24' }}>{status}</p>}
      {editing && <p style={{ margin: 0, fontSize: 12, color: '#a78bfa' }}>Arraste sobre o vídeo para desenhar cada vaga amarela. Depois escolha a mesa (1 a 14) de cada vaga na lista ao lado.</p>}

      <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        {/* Vídeo + desenho */}
        <div style={{ position: 'relative', flex: '1 1 640px', maxWidth: 1100, background: '#000', borderRadius: 8, overflow: 'hidden', minHeight: 240 }}>
          <video ref={videoRef} muted playsInline style={{ width: '100%', display: 'block' }} />
          <canvas ref={overlayRef} onMouseDown={onDown} onMouseMove={onMove} onMouseUp={onUp} onMouseLeave={onUp}
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', cursor: editing ? 'crosshair' : 'default' }} />
          {!running && <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#64748b', fontSize: 13 }}>Câmera parada</div>}
        </div>

        {/* Vagas */}
        <div style={{ flex: '0 0 220px', background: '#1a1d2e', border: '1px solid #2d3048', borderRadius: 8, padding: 12 }}>
          <p style={{ margin: '0 0 8px', fontSize: 12, fontWeight: 700, color: '#e2e8f0' }}>Vagas ({cfg.bays.length})</p>
          {cfg.bays.length === 0 && <p style={{ margin: 0, fontSize: 11, color: '#64748b' }}>Nenhuma vaga. Clique em ✏ Editar vagas e arraste sobre o vídeo.</p>}
          {cfg.bays.map(b => {
            const st = bayStates[b.id]?.kind ?? 'free'
            return (
              <div key={b.id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                <span style={{ width: 8, height: 8, borderRadius: 4, background: STATE_COLOR[st] }} />
                <select value={dockKey(b.dock)} onChange={e => setCfg({ ...cfg, bays: cfg.bays.map(x => (x.id === b.id ? { ...x, dock: e.target.value } : x)) })} style={{ ...field, width: 100 }}>
                  {DOCK_OPTIONS.map(d => {
                    const taken = cfg.bays.some(x => x.id !== b.id && dockKey(x.dock) === d)
                    return <option key={d} value={d} disabled={taken}>{d}{taken ? ' (em uso)' : ''}</option>
                  })}
                </select>
                <button onClick={() => setCfg({ ...cfg, bays: cfg.bays.filter(x => x.id !== b.id) })} title="Remover vaga" style={{ ...btn('transparent'), color: '#f87171', padding: '2px 6px' }}>✕</button>
              </div>
            )
          })}
        </div>
      </div>

      {/* Histórico do dia */}
      <div style={{ background: '#1a1d2e', border: '1px solid #2d3048', borderRadius: 8, padding: 12 }}>
        <p style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 700, color: '#e2e8f0' }}>
          Chegadas nas mesas · {today.split('-').reverse().join('/')}
          <span style={{ fontWeight: 400, color: '#8892a4', fontSize: 12 }}> — {stats.total} chegada(s), {stats.matched} com chamada no SPX, <span style={{ color: '#f87171' }}>{stats.late} com {cfg.lateMin}+ min</span>{stats.avg !== undefined ? `, média ${fmtDelay(stats.avg)}` : ''}</span>
        </p>
        {arrivals.length === 0 ? <p style={{ margin: 0, fontSize: 12, color: '#64748b' }}>Nenhuma chegada registrada hoje.</p> : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead><tr style={{ color: '#8892a4', textAlign: 'left' }}>
              {['Mesa', 'Motorista', 'AT', 'Chamado às', 'Chegou às', 'Demora', 'Saiu às', 'Foto'].map(h => <th key={h} style={{ padding: '4px 6px', borderBottom: '1px solid #2d3048' }}>{h}</th>)}
            </tr></thead>
            <tbody>
              {[...arrivals].sort((a, b) => (b.delaySec ?? -1) - (a.delaySec ?? -1)).map(a => {
                const late = a.delaySec !== undefined && a.delaySec >= cfg.lateMin * 60
                return (
                  <tr key={a.id} style={{ color: '#e2e8f0' }}>
                    <td style={{ padding: '4px 6px' }}>{dockKey(a.dock)}</td>
                    <td style={{ padding: '4px 6px' }}>{a.driverName ? `${a.driverName} (${a.driverId})` : <span style={{ color: '#64748b' }}>sem chamada no SPX</span>}</td>
                    <td style={{ padding: '4px 6px', fontFamily: 'monospace' }}>{a.atId ?? '—'}</td>
                    <td style={{ padding: '4px 6px' }}>{fmtTime(a.calledAt)}</td>
                    <td style={{ padding: '4px 6px' }}>{fmtTime(a.arrivedAt)}</td>
                    <td style={{ padding: '4px 6px', fontWeight: 700, color: late ? '#f87171' : a.delaySec !== undefined ? '#4ade80' : '#64748b' }}>{fmtDelay(a.delaySec)}</td>
                    <td style={{ padding: '4px 6px' }}>{fmtTime(a.leftAt)}</td>
                    <td style={{ padding: '4px 6px' }}>{a.snapshot ? <button onClick={() => setPhoto(a)} style={{ ...btn('#334155'), padding: '2px 8px' }}>📷</button> : '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {photo && (
        <div onClick={() => setPhoto(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.75)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 3000 }}>
          <div style={{ background: '#1a1d2e', borderRadius: 8, padding: 12, maxWidth: '90vw' }}>
            <img src={photo.snapshot} alt="" style={{ maxWidth: '85vw', maxHeight: '75vh', display: 'block' }} />
            <p style={{ margin: '8px 0 0', fontSize: 12, color: '#e2e8f0' }}>{dockKey(photo.dock)} · {photo.driverName ?? 'sem chamada'} · chegou {fmtTime(photo.arrivedAt)} · demora {fmtDelay(photo.delaySec)}</p>
          </div>
        </div>
      )}
    </div>
  )
}
