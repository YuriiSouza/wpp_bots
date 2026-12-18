// Chaves que nunca saem deste aparelho: não vão para a planilha de sync e não são apagadas/trocadas pelo modo demo.
// spx:credentials = sessão do SPX (segredo); spx:sheets-config = qual planilha usar; spx:header = dia/turno da tela.
export const LOCAL_ONLY_KEYS: ReadonlySet<string> = new Set(['spx:sheets-config', 'spx:header', 'spx:credentials'])
