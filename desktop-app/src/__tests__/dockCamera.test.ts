import { describe, it, expect } from 'vitest'
import { stepBays, matchCall, attachCall, type Bay, type BayState } from '../renderer/src/lib/dockCamera'
import { decodeYolox, nms } from '../renderer/src/lib/yolox'
import type { QueueEntry } from '../renderer/src/lib/queueListParser'

const bay: Bay = { id: 'b1', dock: 'Mesa 6', x: 0.1, y: 0.1, w: 0.2, h: 0.3 }
const car = { x: 0.12, y: 0.15, w: 0.15, h: 0.2, label: 'carro', score: 0.8 }
const cfg = { dwellSec: 5, leaveSec: 10 }
const id = () => 'a1'

describe('stepBays', () => {
  it('só conta chegada depois do tempo de permanência, com a hora em que o veículo apareceu', () => {
    let st: Record<string, BayState> = {}
    let r = stepBays(st, [bay], [car], 1000, cfg, id); st = r.states
    expect(r.events).toEqual([])
    r = stepBays(st, [bay], [car], 4000, cfg, id); st = r.states
    expect(r.events).toEqual([])
    r = stepBays(st, [bay], [car], 6000, cfg, id); st = r.states
    expect(r.events).toEqual([{ type: 'arrived', bay, at: 1000 }])
  })
  it('perder o veículo por um instante não gera saída nem nova chegada', () => {
    let st: Record<string, BayState> = { b1: { kind: 'occupied', since: 0, arrivalId: 'a1' } }
    st = stepBays(st, [bay], [], 1000, cfg, id).states
    const r = stepBays(st, [bay], [car], 3000, cfg, id)
    expect(r.events).toEqual([])
    expect(r.states.b1).toEqual({ kind: 'occupied', since: 0, arrivalId: 'a1' })
  })
  it('saída depois de leaveSec sem veículo', () => {
    let st: Record<string, BayState> = { b1: { kind: 'occupied', since: 0, arrivalId: 'a1' } }
    st = stepBays(st, [bay], [], 1000, cfg, id).states
    const r = stepBays(st, [bay], [], 11000, cfg, id)
    expect(r.events).toEqual([{ type: 'left', bay, at: 1000, arrivalId: 'a1' }])
  })
  it('veículo fora da vaga não conta', () => {
    const r = stepBays({}, [bay], [{ ...car, x: 0.6 }], 0, cfg, id)
    expect(r.states.b1).toEqual({ kind: 'free' })
  })
})

const entry = (dock: string, calledAt: number, driverId = '1'): QueueEntry => ({
  queueNumber: '', driverId, driverName: 'Fulano', agency: '', arrival: '', arrivalMin: null, waitingTime: '', waitingMin: null,
  cage: 'A-1', letter: 'A', atId: 'AT' + driverId, cluster: '', situation: 'calling', dock, calledAt,
})

describe('matchCall / attachCall', () => {
  const arrivedAt = 1_000_000_000_000
  it('pega a chamada mais recente da mesma mesa antes da chegada', () => {
    const e = [entry('MESA 6', arrivedAt / 1000 - 900, '1'), entry('Mesa  6', arrivedAt / 1000 - 300, '2'), entry('Mesa 7', arrivedAt / 1000 - 60, '3')]
    expect(matchCall('Mesa 6', arrivedAt, e)?.driverId).toBe('2')
  })
  it('ignora chamada muito depois da chegada', () => {
    expect(matchCall('Mesa 6', arrivedAt, [entry('Mesa 6', arrivedAt / 1000 + 600)])).toBeNull()
  })
  it('calcula a demora em segundos', () => {
    const a = attachCall({ id: 'x', dock: 'Mesa 6', arrivedAt }, [entry('Mesa 6', arrivedAt / 1000 - 420)])
    expect(a.delaySec).toBe(420)
    expect(a.atId).toBe('AT1')
  })
})

describe('yolox', () => {
  it('decodifica uma âncora da grade 8 e filtra pela classe', () => {
    const n = 52 * 52 + 26 * 26 + 13 * 13
    const out = new Float32Array(n * 85)
    const i = 10 * 52 + 20 // gy=10, gx=20, passo 8
    out.set([0.5, 0.5, Math.log(4), Math.log(2), 0.9], i * 85)
    out[i * 85 + 5 + 2] = 0.9 // carro
    const d = decodeYolox(out, { 2: 'carro' }, 0.3)
    expect(d).toHaveLength(1)
    expect(d[0].cls).toBe(2)
    expect(d[0].x).toBeCloseTo((20.5 * 8) - 16)
    expect(d[0].w).toBeCloseTo(32)
    expect(decodeYolox(out, { 7: 'caminhão' }, 0.3)).toHaveLength(0)
  })
  it('nms remove caixa sobreposta de menor pontuação', () => {
    const a = { x: 0, y: 0, w: 10, h: 10, score: 0.9, cls: 2 }
    const b = { x: 1, y: 1, w: 10, h: 10, score: 0.5, cls: 7 }
    expect(nms([b, a], 0.45)).toEqual([a])
  })
})

import { arrivalsToRows, rowsToArrivals, mergeArrivals } from '../renderer/src/lib/dockCamera'

describe('planilha da câmera', () => {
  const a = { id: 'x', dock: 'Mesa 6', arrivedAt: 1_700_000_000_000, calledAt: 1_699_999_700_000, delaySec: 300, driverId: '9', driverName: 'Fulano', atId: 'AT1', snapshot: 'data:...' }
  it('ida e volta pelas linhas (sem foto)', () => {
    const back = rowsToArrivals(arrivalsToRows([a]))
    expect(back).toEqual([{ id: 'x', dock: 'Mesa 6', arrivedAt: a.arrivedAt, calledAt: a.calledAt, delaySec: 300, driverId: '9', driverName: 'Fulano', atId: 'AT1', leftAt: undefined }])
  })
  it('mescla: local vence e mantém a foto; remoto completa', () => {
    const remote = { id: 'x', dock: 'Mesa 6', arrivedAt: a.arrivedAt, leftAt: a.arrivedAt + 60_000 }
    const m = mergeArrivals([{ id: 'x', dock: 'Mesa 6', arrivedAt: a.arrivedAt, snapshot: 's' }], [remote, { id: 'y', dock: 'Mesa 1', arrivedAt: 1 }])
    expect(m).toHaveLength(2)
    expect(m.find(z => z.id === 'x')).toMatchObject({ snapshot: 's', leftAt: a.arrivedAt + 60_000 })
  })
})

describe('nms pessoa × veículo', () => {
  it('pessoa sobre o carro não apaga o carro', () => {
    const car = { x: 0, y: 0, w: 10, h: 10, score: 0.6, cls: 2 }
    const person = { x: 1, y: 1, w: 9, h: 9, score: 0.9, cls: 0 }
    expect(nms([car, person], 0.45)).toHaveLength(2)
  })
})
