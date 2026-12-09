// Importa relatórios baixados direto no celular (seletor de arquivos), parseando
// com os mesmos parsers do PC e salvando nos mesmos stores (a UI reage via storage).
import * as DocumentPicker from 'expo-document-picker'
import * as FileSystem from 'expo-file-system/legacy'
import { parseCallUpCsv } from './callUpParser'
import { parseForwardOrderCsv } from './forwardOrderParser'
import { parseWorkPreferenceXlsx } from './workPreferenceParser'
import { parseDriverCsv } from './driverParser'
import { reportStore } from './reportStore'
import { localStore } from './localStore'
import { getGlobalConfig } from './globalConfig'

export type ReportKind = 'drivers' | 'callup' | 'forward' | 'workpref'

export const REPORT_LABEL: Record<ReportKind, string> = {
  drivers: 'Motoristas (br_driver_*.csv)',
  callup: 'Call Up (br_export_call_up_*.csv)',
  forward: 'Pacotes · Forward Order (export_forward_order_*.csv)',
  workpref: 'Work Preference (.xlsx)',
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64) // Hermes (RN 0.86) tem atob
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes.buffer
}

// Abre o seletor, lê o arquivo escolhido e salva no store certo. Devolve o resumo.
// Lança Error('cancelado') se o usuário fechar o seletor.
export async function importReport(kind: ReportKind): Promise<string> {
  const isXlsx = kind === 'workpref'
  const res = await DocumentPicker.getDocumentAsync({
    type: isXlsx
      ? ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '*/*']
      : ['text/csv', 'text/comma-separated-values', 'text/plain', '*/*'],
    copyToCacheDirectory: true,
  })
  if (res.canceled || !res.assets?.[0]) throw new Error('cancelado')
  const asset = res.assets[0]
  const name = asset.name ?? 'arquivo'

  if (kind === 'workpref') {
    const b64 = await FileSystem.readAsStringAsync(asset.uri, { encoding: FileSystem.EncodingType.Base64 })
    const data = parseWorkPreferenceXlsx(base64ToArrayBuffer(b64), name)
    reportStore.saveWorkPref(data)
    return `Work Preference importado: ${data.drivers.length} motoristas (${name}).`
  }

  const text = await FileSystem.readAsStringAsync(asset.uri, { encoding: FileSystem.EncodingType.UTF8 })
  if (kind === 'drivers') {
    const p = parseDriverCsv(text)
    if (p.error) throw new Error(p.error)
    localStore.saveDrivers(p.drivers, { total: p.drivers.length, fileName: name })
    return `${p.drivers.length} motoristas importados (${name}).`
  }
  if (kind === 'callup') {
    const data = parseCallUpCsv(text, name, getGlobalConfig())
    reportStore.saveCallUp(data)
    return `Call Up importado: ${data.totalCalls} chamadas (${name}).`
  }
  const data = parseForwardOrderCsv(text, name)
  reportStore.saveForwardOrder(data)
  return `Pacotes importados: ${data.totalPackages} (${name}).`
}
