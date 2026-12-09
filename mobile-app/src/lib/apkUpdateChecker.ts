// Verifica nas Releases do GitHub (repo público, sem autenticação) se há um APK de
// versão maior que a instalada e, se houver, devolve o link direto para download.
import Constants from 'expo-constants'

const GITHUB_REPO = 'YuriiSouza/wpp_bots'

export interface ApkUpdate {
  version: string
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

interface GithubRelease {
  tag_name: string
  draft: boolean
  prerelease: boolean
  assets: { name: string; browser_download_url: string }[]
}

export async function checkApkUpdate(): Promise<ApkUpdate | null> {
  const current = Constants.expoConfig?.version ?? '0.0.0'

  const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=30`, {
    headers: { Accept: 'application/vnd.github+json' },
  })
  if (!res.ok) throw new Error(`GitHub ${res.status}`)
  const releases = (await res.json()) as GithubRelease[]

  // Entre as releases com APK anexado, pega a de maior versão (a tag pode vir como "v1.3.2").
  let best: { version: string; url: string } | null = null
  for (const r of releases) {
    if (r.draft) continue
    const apk = r.assets?.find(a => /\.apk$/i.test(a.name))
    if (!apk) continue
    const m = (r.tag_name || '').match(/(\d+\.\d+\.\d+)/)
    if (!m) continue
    if (!best || compareVersions(m[1], best.version) > 0) best = { version: m[1], url: apk.browser_download_url }
  }

  if (!best || compareVersions(best.version, current) <= 0) return null
  return { version: best.version, url: best.url, current }
}
