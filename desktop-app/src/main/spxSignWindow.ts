// Janela logada no SPX que ASSINA cada consulta. Porte de electron/parcel.js do app show_results.
//
// Por quê: o SPX exige uma assinatura antirrobô (x-sap-ri / x-sap-sec) NOVA a cada requisição, gerada
// só pelo JS do próprio site. Repetir o cURL colado reusa uma assinatura de uso único → o SPX recusa
// com 90309999. Aqui abrimos uma janela logada e disparamos cada fetch DENTRO dela (executeJavaScript):
// o próprio SPX assina a chamada. O renderer nunca fala com o SPX direto.
//
// Segurança: os cookies ficam numa partição SEM 'persist:' → só na memória do processo, nunca no disco
// e nunca em log. A janela mostra dados do SPX (locais, do próprio usuário).
import { BrowserWindow, session } from 'electron'

const SPX_ORIGIN = 'https://spx.shopee.com.br'
const PARTITION = 'spx' // sem 'persist:' → cookies só na memória
const SDK_WARMUP_MS = 2500  // espera o SDK antirrobô do site iniciar depois que a página carrega
const SIGN_TIMEOUT_MS = 20000 // limite de uma chamada feita dentro da página

// Cabeçalhos que o navegador/página define sozinho (e assina): não adianta mandar à mão.
const PAGE_FORBIDDEN = /^(cookie|referer|origin|host|content-length|connection|x-sap-ri|x-sap-sec)$/i
const pageHeaders = (h: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(h || {}).filter(([k, v]) => v !== '' && !PAGE_FORBIDDEN.test(k)))

let signWin: BrowserWindow | null = null
let signReady: Promise<void> | null = null

// "nome=valor; nome2=valor2" → [{ name, value }], ignorando pedaços vazios/sem "=".
function cookiePairs(str: string): { name: string; value: string }[] {
  return String(str || '').split(';').map(s => s.trim()).filter(Boolean)
    .map(p => { const i = p.indexOf('='); return i < 0 ? null : { name: p.slice(0, i).trim(), value: p.slice(i + 1).trim() } })
    .filter((c): c is { name: string; value: string } => c !== null)
}

/** (Re)injeta os cookies do cURL na partição em memória e abre a janela logada, esperando o SDK antirrobô iniciar. */
export async function initSignWindow(cookieStr: string): Promise<void> {
  const ses = session.fromPartition(PARTITION)
  try { await ses.clearStorageData({ storages: ['cookies'] }) } catch { /* ok */ }
  for (const c of cookiePairs(cookieStr)) {
    // Alguns cookies valem para o domínio raiz, outros só para o host: tenta os dois.
    for (const domain of ['.shopee.com.br', 'spx.shopee.com.br']) {
      try { await ses.cookies.set({ url: SPX_ORIGIN, name: c.name, value: c.value, domain, path: '/', secure: true }); break } catch { /* tenta o próximo domínio */ }
    }
  }
  if (!signWin || signWin.isDestroyed()) {
    signWin = new BrowserWindow({
      show: true,
      width: 1200,
      height: 800,
      title: 'SPX — faça login aqui (janela que assina as consultas)',
      webPreferences: { partition: PARTITION, backgroundThrottling: false },
    })
    signWin.on('closed', () => { signWin = null; signReady = null })
  }
  const win = signWin
  signReady = new Promise<void>(res => {
    const done = (): void => { try { win.webContents.removeListener('did-finish-load', done) } catch { /* ok */ } setTimeout(res, SDK_WARMUP_MS) }
    win.webContents.on('did-finish-load', done)
    win.webContents.once('did-fail-load', () => setTimeout(res, SDK_WARMUP_MS))
  })
  signWin.loadURL(`${SPX_ORIGIN}/`)
  await signReady
}

/** Fecha a janela e esquece a sessão em memória (o usuário colou outro cURL ou limpou a sessão). */
export function closeSignWindow(): void {
  if (signWin && !signWin.isDestroyed()) signWin.destroy()
  signWin = null
  signReady = null
}

/** Há uma janela logada pronta para assinar as consultas? */
export function signWindowReady(): boolean {
  return !!(signWin && !signWin.isDestroyed())
}

/**
 * Roda o fetch DENTRO da página logada (o SPX assina a chamada com SAP válido). Devolve { status, body }.
 * status 0 = a janela não respondeu (fechada/sem resposta): quem chama deve cair no replay do cURL.
 */
export async function signingFetch(
  url: string,
  method: 'GET' | 'POST',
  headers: Record<string, string>,
  body?: string,
): Promise<{ status: number; body: string }> {
  if (!signWin || signWin.isDestroyed()) return { status: 0, body: '' }
  if (signReady) { try { await signReady } catch { /* ok */ } }
  const h = pageHeaders(headers)
  // O x-csrftoken tem de bater com a sessão da página: pega o da própria página logada se o chamador não mandou.
  const code = `(async () => { try {
    const h = ${JSON.stringify(h)};
    const m = document.cookie.match(/(?:^|;\\s*)csrftoken=([^;]+)/);
    if (m && !h['x-csrftoken']) h['x-csrftoken'] = decodeURIComponent(m[1]);
    const r = await fetch(${JSON.stringify(url)}, { method: ${JSON.stringify(method)}, headers: h, body: ${body != null ? JSON.stringify(body) : 'undefined'}, credentials: 'include', redirect: 'manual' });
    return { status: r.status, body: await r.text() };
  } catch (e) { return { status: 0, body: '', err: String((e && e.message) || e) }; } })()`
  const timeout = new Promise<{ status: number; body: string }>(res => setTimeout(() => res({ status: 0, body: '' }), SIGN_TIMEOUT_MS))
  try {
    const out = (await Promise.race([signWin.webContents.executeJavaScript(code, true), timeout])) as { status: number; body: string }
    return { status: out.status, body: out.body || '' }
  } catch {
    return { status: 0, body: '' }
  }
}
