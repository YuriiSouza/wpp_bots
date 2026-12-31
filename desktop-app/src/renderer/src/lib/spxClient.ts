// Motor único de consulta ao SPX (rastreio da duplicação de retry/antirrobô que havia em cada spx*Fetcher).
// Porte da lógica do app show_results (js/parcel-spx.js) adaptada à arquitetura deste app: o renderer nunca
// fala com a rede direto — toda chamada passa pelo IPC 'spx-get' / 'spx-post' do processo principal.
//
// O que o motor dá, que os fetchers isolados não davam:
//  - uma fila GLOBAL (CONCURRENCY + intervalo mínimo entre inícios): o app inteiro nunca dispara rajada;
//  - pausa do antirrobô (90309999) GLOBAL: quando UMA consulta apanha, TODAS esperam (antes cada fetcher
//    esperava sozinho e as outras continuavam martelando o SPX);
//  - "queima" da assinatura x-sap-* no 1º bloqueio: para de reusá-la no resto do lote (é de uso único);
//  - leitura comum das recusas (sessão expirada × antirrobô × erro de retcode).
import { getSpxCreds, spxGetHeaders, spxPostHeaders } from './spxCommon'

// Sessão do SPX recusada de verdade: não adianta repetir, o usuário tem de colar um cURL novo.
export class SpxSessionError extends Error {}

const CONCURRENCY = 2 // chamadas ao mesmo tempo no app inteiro: rajadas disparam o antirrobô do SPX (90309999)
const ATTEMPTS = 4    // tentativas por consulta, contando a primeira
// falha comum · antirrobô · intervalo mínimo entre inícios de chamadas (lote não vira rajada)
const timing = { retryMs: 800, blockMs: 2500, gapMs: 700 }

const SESSION_MSG = 'Sessão do SPX recusada — cole um cURL novo em Atribuição › SPX.'
const BLOCK_MSG = 'SPX antirrobô (90309999) — a sessão está ok; aguarde ~1 min e tente de novo.'

const sleep = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms))

// Estado global compartilhado por todas as consultas desta janela.
const gate = { until: 0, refusals: 0 } // `until` = horário em que a pausa do antirrobô acaba
let active = 0
let nextStart = 0 // horário em que a próxima chamada pode começar — dá ritmo sustentável no lote
const waiting: (() => void)[] = []
// A assinatura x-sap-* é de uso único: depois do 1º bloqueio, paramos de reusá-la nesta sessão.
let sapBurned = false
let lastSapRi = '' // detecta cURL novo (x-sap-ri diferente) para rearmar o SAP

// Roda fn quando houver vaga. A pausa do antirrobô vale para TODAS as consultas, não só a que foi recusada.
async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  while (active >= CONCURRENCY) await new Promise<void>(r => waiting.push(r))
  active++
  try {
    // Reserva um horário de início respeitando a pausa do antirrobô E o intervalo mínimo entre chamadas.
    const start = Math.max(Date.now(), nextStart, gate.until)
    nextStart = start + timing.gapMs
    for (let w: number; (w = start - Date.now()) > 0; ) await sleep(w)
    return await fn()
  } finally {
    active--
    const next = waiting.shift()
    if (next) next()
  }
}

/** Situação da pausa, para a tela mostrar quando o SPX está segurando as consultas. */
export function spxThrottleStatus(): { pausedMs: number; refusals: number } {
  return { pausedMs: Math.max(0, gate.until - Date.now()), refusals: gate.refusals }
}

// 90309999 = antirrobô do SPX: a sessão continua válida (o corpo traz "is_login":true), é só esperar.
const isAntiBot = (text: string): boolean => /90309999/.test(text)
// Falha real de sessão: 401, redirecionamento para o login, ou 403 sem sinal de login ativo.
// (No POST o IPC não devolve o status; aí a detecção fica por conta do corpo não-JSON, tratado abaixo.)
const isSessionFail = (status: number, text: string): boolean =>
  status === 401 || (status >= 300 && status < 400) || (status === 403 && !isAntiBot(text) && !/"is_login"\s*:\s*true/.test(text))

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>
type Once =
  | { ok: true; data: Body }
  | { ok: false; error: string; blocked?: boolean; noSession?: boolean }

// Uma chamada, sem repetir.
async function callOnce(method: 'GET' | 'POST', url: string, body: string | undefined, headers: Record<string, string>): Promise<Once> {
  let status = 0
  let text = ''
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ipc = (window as any).electron?.ipcRenderer
    if (!ipc?.invoke) return { ok: false, noSession: true, error: 'Feche e abra o app de novo para ativar as consultas ao SPX.' }
    if (method === 'GET') {
      const res = await ipc.invoke('spx-get', { url, headers }) as { status: number; body: string }
      status = res?.status ?? 0
      text = String(res?.body ?? '')
    } else {
      // 'spx-post' devolve só o corpo (string); o status HTTP não vem por aqui.
      text = String(await ipc.invoke('spx-post', { url, headers, body }) ?? '')
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    if (/No handler registered/i.test(msg)) return { ok: false, noSession: true, error: 'Feche e abra o app de novo para ativar as consultas ao SPX.' }
    return { ok: false, error: /timeout|abort/i.test(msg) ? 'Tempo esgotado na consulta ao SPX' : 'Sem conexão com o SPX' }
  }
  if (status === 429 || status >= 500) return { ok: false, error: `SPX respondeu HTTP ${status}` }
  if (isAntiBot(text)) { gate.refusals++; return { ok: false, blocked: true, error: BLOCK_MSG } }
  if (isSessionFail(status, text)) return { ok: false, noSession: true, error: SESSION_MSG }
  let data: Body | null = null
  try { data = JSON.parse(text) } catch { /* página de login em HTML: tratada abaixo */ }
  if (!data || typeof data !== 'object') return { ok: false, noSession: true, error: SESSION_MSG }
  if (data.retcode != null && data.retcode !== 0) {
    return { ok: false, error: `SPX: ${String(data.message ?? data.msg ?? 'erro').slice(0, 160)} (retcode ${data.retcode})` }
  }
  return { ok: true, data }
}

// Consulta ao SPX com até ATTEMPTS tentativas. Sessão recusada não se repete (lança SpxSessionError).
// Devolve o corpo JSON inteiro (os fetchers leem `.data.total` / `.data.list` como antes).
async function request(method: 'GET' | 'POST', url: string, body?: string): Promise<Body> {
  const creds = getSpxCreds()
  if (!creds?.cookie) throw new SpxSessionError('Sessão do SPX não configurada. Cole o cURL em Atribuição › SPX.')
  // cURL novo (assinatura SAP diferente) rearma o reuso do x-sap-*.
  const sapRi = creds['x-sap-ri'] ?? ''
  if (sapRi !== lastSapRi) { lastSapRi = sapRi; sapBurned = false }
  const hasSap = !!(creds['x-sap-ri'] || creds['x-sap-sec'])

  let lastErr = 'falha na consulta ao SPX'
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    // SAP só na 1ª tentativa e enquanto não foi "queimado": é assinatura de uso único.
    const withSap = hasSap && !sapBurned && attempt === 1
    const headers = method === 'GET' ? spxGetHeaders(creds, withSap) : spxPostHeaders(creds, withSap)
    const r = await withSlot(() => callOnce(method, url, body, headers))
    if (r.ok) return r.data
    if (r.noSession) throw new SpxSessionError(r.error)
    lastErr = r.error
    if (attempt >= ATTEMPTS) break
    if (r.blocked) {
      if (withSap) sapBurned = true // a assinatura já era: para de reusá-la no resto do lote
      gate.until = Math.max(gate.until, Date.now() + timing.blockMs * attempt)
    } else {
      await sleep(timing.retryMs * attempt)
    }
  }
  throw new Error(lastErr)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function invoke<T>(channel: string, arg: Record<string, unknown>): Promise<T | undefined> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ipc = (window as any).electron?.ipcRenderer
  return ipc?.invoke ? ipc.invoke(channel, arg) : Promise.resolve(undefined)
}

/**
 * Abre (ou renova) a janela logada do SPX que assina as consultas: é ela que gera o x-sap-* novo a cada
 * chamada, acabando com o antirrobô 90309999. Chamar ao salvar o cURL e na abertura do app (se houver sessão).
 */
export function openSpxSignWindow(cookie: string): Promise<{ ok: boolean; error?: string } | undefined> {
  return invoke('spx-sign-init', { cookie })
}

/** Fecha a janela que assina e esquece a sessão em memória (ao limpar a sessão do SPX). */
export function closeSpxSignWindow(): Promise<unknown> {
  return invoke('spx-sign-close', {})
}

/** GET autenticado no SPX. Devolve o corpo JSON inteiro. Lança SpxSessionError se a sessão expirar. */
export function spxGet<T = Body>(url: string): Promise<T> {
  return request('GET', url) as Promise<T>
}

/** POST autenticado no SPX (JSON). Devolve o corpo JSON inteiro. Lança SpxSessionError se a sessão expirar. */
export function spxPost<T = Body>(url: string, payload: unknown): Promise<T> {
  return request('POST', url, JSON.stringify(payload)) as Promise<T>
}
