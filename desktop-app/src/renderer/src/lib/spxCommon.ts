// Sessão do SPX compartilhada por todas as chamadas ao portal (fetchers e gravações).
// As credenciais vêm de um cURL colado pelo usuário e ficam só neste aparelho (LOCAL_ONLY no sync).

export const SPX_CREDS_KEY = 'spx:credentials'
export const SPX_ORIGIN = 'https://spx.shopee.com.br'

/** Credenciais salvas da sessão do SPX, ou null se não configuradas/corrompidas. */
export function getSpxCreds(): Record<string, string> | null {
  try { const raw = localStorage.getItem(SPX_CREDS_KEY); return raw ? JSON.parse(raw) : null } catch { return null }
}

/** Salva a sessão do SPX (a partir do cURL colado). */
export function saveSpxCreds(creds: Record<string, string>) {
  localStorage.setItem(SPX_CREDS_KEY, JSON.stringify(creds))
}

/** Remove a sessão do SPX deste aparelho. */
export function clearSpxCreds() {
  localStorage.removeItem(SPX_CREDS_KEY)
}

// As assinaturas x-sap-* são geradas por requisição pelo site (antirrobô). Reaproveitá-las só vale na
// 1ª tentativa; depois de um bloqueio elas "queimam" e a chamada deve repetir SEM elas. Por isso os
// montadores de cabeçalho recebem `withSap`: o motor (spxClient.ts) decide quando incluí-las.
function sapHeaders(creds: Record<string, string>, withSap: boolean): Record<string, string> {
  if (!withSap) return {}
  const h: Record<string, string> = {}
  if (creds['x-sap-ri']) h['x-sap-ri'] = creds['x-sap-ri']
  if (creds['x-sap-sec']) h['x-sap-sec'] = creds['x-sap-sec']
  return h
}

/** Cabeçalhos das chamadas POST da API do portal (mesmos que o site envia). `withSap` inclui as assinaturas x-sap-*. */
export function spxPostHeaders(creds: Record<string, string>, withSap = true): Record<string, string> {
  return {
    'accept': 'application/json, text/plain, */*',
    'app': 'FMS Portal',
    'content-type': 'application/json;charset=UTF-8',
    'cookie': creds['cookie'] ?? '',
    'device-id': creds['device-id'] ?? '',
    'origin': SPX_ORIGIN,
    'referer': SPX_ORIGIN + '/',
    'x-csrftoken': creds['x-csrftoken'] ?? '',
    ...sapHeaders(creds, withSap),
  }
}

/** Cabeçalhos das chamadas GET da API do portal (ex.: detalhe da AT), iguais aos que o navegador envia. */
export function spxGetHeaders(creds: Record<string, string>, withSap = true): Record<string, string> {
  return {
    'accept': 'application/json, text/plain, */*',
    'accept-language': creds['accept-language'] || 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
    'app': 'FMS Portal',
    'cookie': creds['cookie'] ?? '',
    'device-id': creds['device-id'] ?? '',
    'referer': SPX_ORIGIN + '/',
    'user-agent': creds['user-agent'] || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'x-csrftoken': creds['x-csrftoken'] ?? '',
    // Mesmos cabeçalhos que o navegador manda numa chamada do próprio site
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'cors',
    'sec-fetch-site': 'same-origin',
    ...sapHeaders(creds, withSap),
  }
}
