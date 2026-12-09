// Verifica no Drive se há um APK de versão maior que a instalada e, se houver,
// devolve os dados para o app oferecer a atualização (o usuário baixa e instala).
import Constants from 'expo-constants'
import { getValidAccessToken } from './googleAuth'

// Pasta do Drive onde ficam os APKs (compartilhada com as contas autorizadas).
const FOLDER_ID = '1ixkdH_rPgY8yIl4RshWkJtuvV9xlbfRW'

export interface ApkUpdate {
  version: string
  name: string
  url: string
  current: string
}

function parseVersion(v: string): number[] {
  return v.split('.').map(n => parseInt(n, 10) || 0)
}

function compareVersions(a: string, b: string): number {
  const x = parseVersion(a)
  const y = parseVersion(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

export async function checkApkUpdate(): Promise<ApkUpdate | null> {
  const current = Constants.expoConfig?.version ?? '0.0.0'
  const token = await getValidAccessToken() // lança NOT_SIGNED_IN se não logado

  const q = encodeURIComponent(`'${FOLDER_ID}' in parents and trashed=false`)
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } },
  )
  const data = (await res.json()) as { files?: { id: string; name: string }[]; error?: { message?: string } }
  if (data.error) throw new Error(data.error.message ?? 'Erro ao listar a pasta de versões no Drive')

  // Só APKs contam (a pasta também guarda os instaladores .exe do desktop).
  let latest: { version: string; name: string; id: string } | null = null
  for (const f of data.files ?? []) {
    if (!/\.apk$/i.test(f.name)) continue
    const m = f.name.match(/(\d+\.\d+\.\d+)/)
    if (!m) continue
    if (!latest || compareVersions(m[1], latest.version) > 0) {
      latest = { version: m[1], name: f.name, id: f.id }
    }
  }

  if (!latest || compareVersions(latest.version, current) <= 0) return null
  return { version: latest.version, name: latest.name, url: `https://drive.google.com/file/d/${latest.id}/view`, current }
}
