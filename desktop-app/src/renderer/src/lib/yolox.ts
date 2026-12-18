// Decodificação da saída do YOLOX (modelo de detecção de objetos, licença Apache-2.0).
// O ONNX oficial devolve [1, N, 85] "cru": por âncora x, y, w, h (relativos à grade), objetividade e 80 classes COCO.
// Aqui viram caixas em pixels da imagem de entrada (416×416), filtradas por pontuação e sobreposição (NMS).

/** Tamanho da imagem de entrada do yolox_nano (px). */
export const YOLOX_INPUT = 416
/** Passos da grade do YOLOX: 52×52, 26×26 e 13×13 células para 416 px. */
const STRIDES = [8, 16, 32]
/** Cor de preenchimento das bordas no redimensionamento, a mesma do treino do YOLOX. */
export const YOLOX_PAD_VALUE = 114

/** Classes COCO que contam como veículo no pátio. */
export const VEHICLE_CLASSES: Record<number, string> = { 2: 'carro', 3: 'moto', 5: 'ônibus', 7: 'caminhão' }
/** Pessoa (classe 0 do COCO): só aparece no vídeo, não ocupa vaga. */
export const PERSON_CLASS: Record<number, string> = { 0: 'pessoa' }
export const PERSON_LABEL = 'pessoa'

export interface Detection {
  x: number; y: number; w: number; h: number // pixels da entrada 416×416 (canto superior esquerdo)
  score: number
  cls: number
}

/** Converte a saída crua [N×85] em caixas, ficando só com as classes pedidas e pontuação ≥ minScore. */
export function decodeYolox(out: Float32Array, classes: Record<number, string>, minScore: number, size = YOLOX_INPUT): Detection[] {
  const dets: Detection[] = []
  const wanted = Object.keys(classes).map(Number)
  let i = 0
  for (const s of STRIDES) {
    const g = size / s
    for (let gy = 0; gy < g; gy++) for (let gx = 0; gx < g; gx++, i++) {
      const o = i * 85
      const obj = out[o + 4]
      if (obj < minScore) continue
      let best = -1, bestScore = 0
      for (const c of wanted) { const sc = obj * out[o + 5 + c]; if (sc > bestScore) { bestScore = sc; best = c } }
      if (best < 0 || bestScore < minScore) continue
      const cx = (out[o] + gx) * s, cy = (out[o + 1] + gy) * s
      const w = Math.exp(out[o + 2]) * s, h = Math.exp(out[o + 3]) * s
      dets.push({ x: cx - w / 2, y: cy - h / 2, w, h, score: bestScore, cls: best })
    }
  }
  return nms(dets, 0.45)
}

/** Interseção sobre união de duas caixas (0–1). */
export function iou(a: Detection, b: Detection): number {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y)
  const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h)
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1)
  const uni = a.w * a.h + b.w * b.h - inter
  return uni > 0 ? inter / uni : 0
}

/** Supressão de não-máximos: de caixas que se sobrepõem mais que `limit`, fica a de maior pontuação. Entre veículos não olha a classe (van e caminhão no mesmo lugar são o mesmo veículo); pessoa e veículo nunca se anulam (motorista descendo do carro). */
export function nms(dets: Detection[], limit: number): Detection[] {
  const sorted = [...dets].sort((a, b) => b.score - a.score)
  const keep: Detection[] = []
  const group = (d: Detection) => (d.cls === 0 ? 'pessoa' : 'veiculo')
  for (const d of sorted) if (keep.every(k => group(k) !== group(d) || iou(k, d) <= limit)) keep.push(d)
  return keep
}
