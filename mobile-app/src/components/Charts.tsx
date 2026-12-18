import { View } from 'react-native'
import Svg, { Circle, G } from 'react-native-svg'
import { C, T } from './ui'

export { Legend } from './HBar'

export interface DonutPart {
  key: string
  value: number
  color: string
}

// Gráfico de rosca. `center` (opcional) é renderizado no meio.
export function Donut({
  parts,
  size = 128,
  thickness = 18,
  center,
}: {
  parts: DonutPart[]
  size?: number
  thickness?: number
  center?: React.ReactNode
}) {
  const total = parts.reduce((s, p) => s + p.value, 0)
  const r = (size - thickness) / 2
  const circ = 2 * Math.PI * r
  const segs = (total > 0 ? parts.filter(p => p.value > 0) : []).map(p => ({ p, dash: (p.value / total) * circ }))
  // offset acumulado sem reatribuir variável no render (regra do React Compiler)
  const offsets = segs.map((_, i) => segs.slice(0, i).reduce((a, s) => a + s.dash, 0))
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={{ position: 'absolute' }}>
        <G rotation={-90} originX={size / 2} originY={size / 2}>
          <Circle cx={size / 2} cy={size / 2} r={r} stroke={C.line} strokeWidth={thickness} fill="none" />
          {segs.map(({ p, dash }, i) => (
            <Circle
              key={p.key}
              cx={size / 2}
              cy={size / 2}
              r={r}
              stroke={p.color}
              strokeWidth={thickness}
              fill="none"
              strokeDasharray={`${dash} ${circ - dash}`}
              strokeDashoffset={-offsets[i]}
            />
          ))}
        </G>
      </Svg>
      {center !== undefined ? (
        <View style={{ alignItems: 'center', justifyContent: 'center' }}>{center}</View>
      ) : null}
    </View>
  )
}

// Anel de progresso para um único percentual (0–100).
export function Ring({
  value,
  size = 88,
  thickness = 10,
  color = C.accent,
  sub,
}: {
  value: number
  size?: number
  thickness?: number
  color?: string
  sub?: string
}) {
  const r = (size - thickness) / 2
  const circ = 2 * Math.PI * r
  const pct = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0))
  const dash = (pct / 100) * circ
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={{ position: 'absolute' }}>
        <G rotation={-90} originX={size / 2} originY={size / 2}>
          <Circle cx={size / 2} cy={size / 2} r={r} stroke={C.line} strokeWidth={thickness} fill="none" />
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            stroke={color}
            strokeWidth={thickness}
            fill="none"
            strokeDasharray={`${dash} ${circ - dash}`}
            strokeLinecap="round"
          />
        </G>
      </Svg>
      <View style={{ alignItems: 'center' }}>
        <T bold size={size >= 80 ? 20 : 15} color={color}>{Math.round(pct)}%</T>
        {sub ? <T size={9} color={C.dim}>{sub}</T> : null}
      </View>
    </View>
  )
}
