**Leia `DOCUMENTACAO.md` antes de qualquer alteração.** Ao mudar regra, constante, tela, chave de armazenamento, tabela ou fluxo, atualize a `DOCUMENTACAO.md` no mesmo commit.

# Regras de trabalho
- Responder sempre em **português do Brasil**.
- Commit e push **só quando o usuário pedir**. Se estiver na `main`, perguntar se cria branch (o fluxo atual do usuário é commitar direto na `main` para release — confirmar a cada vez).
- Push/fetch por HTTPS: `git -c credential.helper='!gh auth git-credential' push https://github.com/YuriiSouza/wpp_bots.git main` (SSH não funciona nesta máquina).
- "Sobe a versão X.Y.Z" = bump + commit + tag `vX.Y.Z` + push (dispara o build do Windows no GitHub Actions). Fora disso, nada de tag, release, build pago (EAS) ou publicação.
- Ações irreversíveis (apagar dados, `git reset --hard`, limpar a planilha `app-data`, gravar em lote no SPX) só com confirmação.
- Não tocar: dados reais do SPX do usuário, a planilha de sync (`app-data`) e a planilha de validação Fiorino, a não ser pelo próprio app.

# Documentação no código
- Toda função exportada com comentário curto: o quê e por quê.
- Número mágico vira constante nomeada com unidade e motivo (ex.: `CALL_LIMIT_MIN = 2 // minutos até a mesa ficar vermelha`). Registrar na tabela de constantes (§12 da DOCUMENTACAO).
- Regra não óbvia: comentar o caso real que a motivou (ex.: "antirrobô do SPX recusa com 90309999").
- Dívida técnica encontrada → §14 "Duplicações e pontos de atenção".

# Clean code
- **Uma fonte da verdade**: procurar em `lib/` antes de criar helper. Regras compartilhadas desktop/mobile hoje estão copiadas (`desktop-app/src/renderer/src/lib` ↔ `mobile-app/src/lib`): ao mudar uma, mudar a outra até serem unificadas.
- Camadas: `src/main` (rede, disco, OAuth) → IPC → `src/preload` → `src/renderer`. No renderer: `App.tsx` → `components/<Tela>/` → `lib/`. `lib/` nunca importa `components/`. Chamadas ao SPX/Google só via IPC (`spx-post`, `spx-get`, `sheets-request`). Regra de negócio em `lib/` (pura, testável), tela só orquestra.
- Sinal para extrair: arquivo > 800 linhas ou função > 80 linhas (ex.: `NoShowReversion/index.tsx` já passou).
- Termos do domínio (usar sempre estes, sem sinônimos): **AT** (assignment task = rota), **rota**, **gaiola** (ex. "A-15"; **letra** = corredor), **cluster**/região, **turno** (`AM | PM1 | PM2`), **dia**, **motorista** (driverId), **veículo** (`MOTO | PASSEIO | FIORINO | VAN`), **DS** / **DS_Real**, **score**, **rodízio**, **dobra**, **bloqueado**, **novato**, **Call Up** / **1ª chamada**, **recusa**, **Work Preference** (disponibilidade), **fila** (carregamento) e **fila da atribuição** (`noShowQueueStore`), **mesa** (dock), **Forward Order** (pacotes em aberto), **crítico**, **EHA**, **3PL**/transportadora, **roteirização**, **First Convocation**.
- TypeScript estrito; sem `any` novo (respostas do SPX devem ganhar tipos). Estados como uniões (`'DISPONIVEL' | 'ATRIBUIDA'`, `LoadStatus`).
- Estado React imutável (copiar antes de alterar). Sem código morto. Desabilitar lint só com comentário do porquê.

# Segurança e privacidade
- **Nunca** colocar no código ou no git: cookies/cURL do SPX, `google-oauth.local.json`, `mobile-app/service-account.local.json`, `backend/credentials/`, `.env` com segredos, tokens. Rodar `bash scripts/check-secrets.sh` antes de commitar. Nunca pedir credenciais no chat.
- Dados pessoais: nome, telefone, placa, CNH, data de nascimento, ID e localização de entregas de motoristas/destinatários. Podem ficar no aparelho e na planilha de sync do próprio usuário. **Não** podem ir para logs públicos, commits, issues, README, dados demo ou serviços de terceiros.
- Fotos da câmera das mesas (`local:dock-arrivals:*`, disco) mostram pessoas: nunca sincronizar, enviar ou commitar; respeitar a retenção configurada.
- Chaves LOCAL_ONLY (`spx:credentials`, `spx:sheets-config`, `spx:header`) nunca sincronizam.
- Toda chamada externa com timeout e erro tratado (padrão: `spxRequest` em `desktop-app/src/main/index.ts`). Validar dado vindo de CSV/planilha/SPX (colunas por nome de cabeçalho, IDs normalizados).
- Gravações no SPX: espaçar (antirrobô 90309999), parar em erro de sessão.
- Dependência ou permissão nova só com justificativa.

# Desempenho
- localStorage tem limite: dado grande vai para `diskStore` (disco via IPC).
- Evitar reler/parsear JSON em toda renderização (ver cache em `localStore.getDrivers`); usar `useMemo` em listas de rotas/fila.
- Processamento pesado de CSV no worker (`workers/processor.worker.ts`).
- SPX: poucas chamadas em paralelo (`CONCURRENCY = 2`), paginação dos fetchers.
- Mobile: AsyncStorage hidratado na abertura; evitar escrever chaves grandes com frequência.

# Validação antes de dar por pronto
```bash
cd desktop-app && export ASDF_NODEJS_VERSION=24.2.0
npx tsc -p tsconfig.web.json --noEmit    # sempre; hoje há 26 erros antigos — não pode aumentar
npx tsc -p tsconfig.node.json --noEmit   # sempre; 0 erros
npx vitest run                                                                    # mudou lib/
cd ../mobile-app && npm run typecheck && npm run lint                             # mudou mobile
cd .. && bash scripts/check-secrets.sh                                            # antes de commit
```
Mudança visual: `npm run dev` em `desktop-app` e conferir a tela. Backend/frontend (legados): `npm run build` na pasta, só se forem alterados.

# Ambiente
- Node via asdf: `export ASDF_NODEJS_VERSION=24.2.0`.
- Não editar à mão: `desktop-app/out/`, `dist-electron/`, `mobile-app/android/` (gerado por `expo prebuild`), `*.tsbuildinfo`, `frontend/components/ui/*` (shadcn), `package-lock.json` (exceto o bump de versão nas linhas 1–12).
- Versão: desktop em `desktop-app/package.json` (+ lock); mobile em `mobile-app/package.json`, e `scripts/set-version.js` copia para `app.json`/Gradle (versionCode = a·10000 + b·100 + c).
- Dados salvos não têm versão de formato: ao mudar o formato de uma chave, manter leitura do formato antigo (ex.: `migrateOldRoutes`, `withCritical`) e documentar. Backend: migrações Prisma em `backend/prisma/migrations`.
- `mobile-app/CLAUDE.md` / `AGENTS.md` têm regras específicas do Expo (SDK 57).
