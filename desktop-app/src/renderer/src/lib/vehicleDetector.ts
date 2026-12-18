// Detector de veículos (YOLOX-nano, ONNX) rodando no próprio computador via onnxruntime-web (WASM, 1 thread).
// Sem internet e sem custo por uso. Modelo em desktop-app/resources/models, lido pelo processo main.
import * as ort from 'onnxruntime-web/wasm'
import { decodeYolox, PERSON_CLASS, VEHICLE_CLASSES, YOLOX_INPUT, YOLOX_PAD_VALUE } from './yolox'
import type { NormBox } from './dockCamera'

let session: Promise<ort.InferenceSession> | null = null

/** Carrega o modelo uma vez só (as chamadas seguintes reaproveitam a mesma sessão). */
export function loadDetector(): Promise<ort.InferenceSession> {
  if (!session) {
    session = (async () => {
      const { model, wasm } = await window.electron.ipcRenderer.invoke('detector:assets') as { model: Uint8Array; wasm: Uint8Array }
      ort.env.wasm.wasmBinary = wasm
      ort.env.wasm.numThreads = 1 // multithread exige isolamento de origem, que a página file:// não tem
      return ort.InferenceSession.create(model)
    })()
    session.catch(() => { session = null }) // deixa tentar de novo depois de um erro
  }
  return session
}

const canvas = document.createElement('canvas')
canvas.width = canvas.height = YOLOX_INPUT
const ctx = canvas.getContext('2d', { willReadFrequently: true })!

/** Detecta veículos (e pessoas, se `withPeople`) no quadro atual do vídeo. Caixas em frações da imagem (0–1). */
export async function detectObjects(video: HTMLVideoElement, minScore: number, withPeople: boolean): Promise<NormBox[]> {
  const classes = withPeople ? { ...VEHICLE_CLASSES, ...PERSON_CLASS } : VEHICLE_CLASSES
  const vw = video.videoWidth, vh = video.videoHeight
  if (!vw || !vh) return []
  const s = await loadDetector()
  // Redimensiona mantendo a proporção e preenche o resto com cinza 114, como no treino do YOLOX
  const r = Math.min(YOLOX_INPUT / vw, YOLOX_INPUT / vh)
  ctx.fillStyle = `rgb(${YOLOX_PAD_VALUE},${YOLOX_PAD_VALUE},${YOLOX_PAD_VALUE})`
  ctx.fillRect(0, 0, YOLOX_INPUT, YOLOX_INPUT)
  ctx.drawImage(video, 0, 0, vw * r, vh * r)
  const px = ctx.getImageData(0, 0, YOLOX_INPUT, YOLOX_INPUT).data
  const n = YOLOX_INPUT * YOLOX_INPUT
  const input = new Float32Array(3 * n)
  for (let i = 0; i < n; i++) { // CHW, ordem BGR, valores 0–255 (sem normalizar)
    input[i] = px[i * 4 + 2]; input[n + i] = px[i * 4 + 1]; input[2 * n + i] = px[i * 4]
  }
  const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, YOLOX_INPUT, YOLOX_INPUT]) })
  const dets = decodeYolox(out[s.outputNames[0]].data as Float32Array, classes, minScore)
  return dets.map(d => ({ x: d.x / r / vw, y: d.y / r / vh, w: d.w / r / vw, h: d.h / r / vh, label: classes[d.cls], score: d.score }))
}
