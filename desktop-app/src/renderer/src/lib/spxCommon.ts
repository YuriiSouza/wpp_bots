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

/** Cabeçalhos das chamadas POST da API do portal (mesmos que o site envia), incluindo as assinaturas x-sap-*. */
export function spxPostHeaders(creds: Record<string, string>): Record<string, string> {
  return {
    'accept': 'application/json, text/plain, */*',
    'app': 'FMS Portal',
    'content-type': 'application/json;charset=UTF-8',
    'cookie': creds['cookie'] ?? '',
    'device-id': creds['device-id'] ?? '',
    'origin': SPX_ORIGIN,
    'referer': SPX_ORIGIN + '/',
    'x-csrftoken': creds['x-csrftoken'] ?? '',
    'x-sap-ri': creds['x-sap-ri'] ?? '',
    'x-sap-sec': creds['x-sap-sec'] ?? '',
  }
}
