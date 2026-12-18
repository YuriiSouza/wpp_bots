# Documentação técnica — wpp_bots / SPX Analytics

> Mapa do projeto para alterações rápidas: **o que existe, onde fica e quais regras de negócio valem**.
> Atualize este arquivo sempre que uma regra mudar. Sem credenciais aqui (veja §9).
> Estado: desktop **1.7.2**, mobile **1.7.1** (dez/2026).

---

## 1. Visão geral

| Pasta | O que é | Stack | Status |
|---|---|---|---|
| `desktop-app/` | **SPX Analytics** — produto principal. Análise de motoristas, convocação, atribuição de rotas no SPX, carregamento, pacotes | Electron + electron-vite + React 18 + TS + Tailwind, Recharts, Leaflet, xlsx, papaparse | Ativo, release por tag |
| `mobile-app/` | Versão Android do SPX Analytics (consulta + atribuição) | Expo SDK 57, expo-router (`src/app`), AsyncStorage | Ativo |
| `backend/` | API NestJS + Prisma (Postgres) + Redis + bot do **Telegram** para motoristas pegarem rotas; enquete de convocação | NestJS, Prisma, Telegraf-like via HTTP, importação de arquivo TSV (Google Sheets removido) | Legado (fluxo antigo, bot) |
| `frontend/` | Painel admin web do backend | Next.js 16, React 19, shadcn/ui | Legado |
| `scripts/check-secrets.sh` | Hook pre-commit que bloqueia credenciais | sh | Ativo |
| `.github/workflows/release-desktop.yml` | Build Windows + publica Release no GitHub ao enviar tag `v*` | GitHub Actions | Ativo |
| `docker-compose.yml` | postgres:16 + backend + frontend | Docker | Legado |

**Fontes de dados de todo o ecossistema** são relatórios/APIs do SPX (Shopee Logistics, `spx.shopee.com.br`) e planilhas Google. Não há servidor próprio para o desktop/mobile: os dados ficam no aparelho e são sincronizados por uma planilha Google (§5).

---

## 2. Desktop (`desktop-app/`)

### 2.1 Processos Electron

| Arquivo | Responsabilidade |
|---|---|
| `src/main/index.ts` | Janela, IPC, proxy HTTP do SPX, Sheets, disco, auto-update |
| `src/main/googleAuth.ts` | OAuth Google (loopback `127.0.0.1` + PKCE), escopo `spreadsheets openid email`. Token salvo criptografado (`safeStorage`) em `userData/google-auth.bin`. Client ID/secret vêm de `google-oauth.local.json` (gitignored), embutidos em build via `__GOOGLE_OAUTH__` (`electron.vite.config.ts`) |
| `src/preload/index.ts` | Expõe `window.electron.ipcRenderer`, `window.auth`, `window.updater`, `window.diskBridge`, `window.fileAPI` |
| `src/renderer/src/env.d.ts` | Tipos dessas APIs |

**Canais IPC** (`main/index.ts`):
- `spx-post` / `spx-get` — chama o SPX pelo `net.fetch` do Chromium (o antirrobô do SPX recusa o `https` do Node com erro **90309999**); se falhar cai no `https` do Node. Remove cabeçalhos proibidos (`FORBIDDEN`). Timeout 30 s (GET 15 s).
- `sheets-request` — chamada à API do Sheets com o token do usuário; **lança erro se o Google devolver `error`**.
- `auth:state | auth:sign-in | auth:sign-out`.
- `disk:get | disk:set | disk:keys` (síncronos) — arquivos `userData/data/<chave sanitizada>.json`.
- `copy-region-image` — print de uma área da janela para a área de transferência (colar no WhatsApp).
- `pick-folder`, `find-latest-file` — acha o arquivo mais recente que casa com um glob na pasta de downloads (xlsx volta em base64).
- `app-version`, `updater:check|download|install` + eventos `updater:*` (electron-updater, GitHub Releases, download só ao clicar).

### 2.2 Renderer — navegação (`src/renderer/src/App.tsx`)

Menu lateral (`App.tsx:71-84`), estado global de **dia** (`selectedDay`) e **turno** (`selectedShift`: `AM | PM1 | PM2`) salvos em `spx:header`. Os relatórios carregados (`callUp`, `forwardOrder`, `workPref`, DS) vivem em estado do `App` e são passados às telas.

| Menu | id | Componente | O que faz |
|---|---|---|---|
| Uploads | `uploads` | `App.tsx` (cards a partir de ~l.870) | Importa todos os relatórios: arrastar arquivo, "buscar na pasta" (`lib/fileFinder.ts` `FILE_PATTERNS`), buscar direto no SPX (Work Preference), colar roteirização (`RoutePasteCard`), buscar motoristas das ATs (`SpxAtDriversCard`) |
| Análise DS | `ds` | `components/Dashboard/` | Dashboard do relatório de resultados (DS_Real, turnos, clusters, SPR…) |
| Novatos | `novatos` | `components/NovatosAnalise/` | Motoristas cuja 1ª rota cai no período; DS rota a rota (meta 95%), faturamento estimado |
| Motoristas | `motoristas` | `components/Motoristas/` | Cadastro SPX (`br_driver_*.csv`), estatísticas, alertas |
| Visão Geral | `perfil` | `components/VisaoGeral/` (+ `RotaDetalhe/` mapa, `DriverProfile/`) | Rotas do turno, atribuição, gaiolas, detalhe da rota com mapa (pacotes CT) |
| Disponibilidade | `disponibilidade` | `components/Disponibilidade/` (+ `Rotatividade.tsx`) | Quem está disponível no dia/turno (Work Preference), rodízio, rotatividade |
| Call Up | `callup` | `components/CallUp/` (`Dashboard.tsx`, `RiscoRecusa.tsx`) | Aceite/recusa, 1ª chamada por AT, risco de recusa, contatados |
| Atribuição | `noshow` | `components/NoShowReversion/` (3,4k linhas) + `VehicleSwap.tsx` | **Núcleo**: reatribuição de rotas recusadas, First Convocation (Fiorino, Novatos, 3PL, Sem motorista), lote, report |
| Carregamento | `carregamento` | `components/Carregamento/` (`Dashboard.tsx`, `Urgentes.tsx`) | Fila de carregamento ao vivo, status de chegada por letra, mesas, **câmera das mesas** (`Camera.tsx`) |
| Pacotes | `pacotes` | `components/ForwardOrder/` | Pacotes em aberto (Delivering/OnHold), críticos, agências, mapa |
| Volumosos | `volumosos` | `components/Volumosos/` | Sugestão de rota Fiorino p/ BR volumoso; rotas Fiorino saindo com Passeio |
| EHA | `eha` | `components/Eha/` | Pacotes "EHA – Não coube no veículo" cruzados com a roteirização |
| Bloqueados | `blocklist` | `components/Blocklist/` | Blocklist manual (mesma chave da Atribuição) |
| Configurações | `config` | `components/Configuracoes/` | `GlobalConfig`, planilha de sync, login Google, dados demo |

Componentes transversais: `GlobalHeader/` (dia/turno), `AlertaDisponibilidade.tsx` (rota atribuída a motorista Suspended/Deactivated), `AlertaPacotes.tsx` (motorista com rota e pacotes em aberto), `Tour/` (tour guiado; textos em `Tour/steps.ts`), `UpdateModal/`, `FileUpload.tsx`. Worker: `workers/processor.worker.ts` (processa o CSV de DS fora da thread de UI).

### 2.3 Bibliotecas (`src/renderer/src/lib/`)

**Parsers de relatórios**
| Arquivo | Entrada | Saída/observações |
|---|---|---|
| `dsCalculator.ts` | CSV de resultados (colunas `date`, `driver_id` obrigatórias) | `analyzeCSV` → `AnalysisResult` (§4.1). Testado em `__tests__/dsCalculator.test.ts` |
| `types.ts` | — | Tipos do DS |
| `driverParser.ts` | `br_driver_*.csv` | `StoredDriver[]`; normaliza ID em notação científica/aspas |
| `workPreferenceParser.ts` | `work_preference_result_*.xlsx` | `WorkPreferenceData` (agenda por data, clusters, veículo com override Fiorino, novato) |
| `callUpParser.ts` | `br_export_call_up_notification_*.csv` | `CallUpAnalysis` (§4.4) |
| `forwardOrderParser.ts` | `export_forward_order_*.csv` | `ForwardOrderAnalysis` (§4.6) |
| `noshowRouteParser.ts` | Roteirização por turno colada (TSV) | `LocalRoute[]` (colunas por nome de cabeçalho) |
| `queueListParser.ts` | QueueList CSV (fila) + janelas de carregamento | `QueueEntry`, `computeLoadWindowMulti`, `windowForLetterMulti` (§4.7) |
| `brAssignmentParser.ts` | `br_assignment_task` CSV | AT → motorista/data |
| `disponibilidadeReportParser.ts` | Relatório de disponibilidade colado (TSV) | status/rodízio/DS por motorista |
| `threePlParser.ts` | Mensagem de transportadora (WhatsApp) | demanda por região/turno (§4.9) |
| `planilhas.ts` | Google Sheets | `fetchRoutingSheet` (roteirização + pacotes CT por rota), `fetchEhaBase` (guia "[IR] Base de BRs"), links por dia/turno |

**Integração SPX** (credenciais em `spx:credentials`, montadas a partir de um cURL colado — `spxCurl.ts`, que extrai `cookie`, `x-csrftoken`, `device-id`, `x-sap-ri`, `x-sap-sec`, `user-agent`, `accept-language`):
| Arquivo | Endpoint |
|---|---|
| `spxWorkPrefFetcher.ts` | POST `/api/driverservice/admin/driver/work_preference/own_fleet/list` (500/página) |
| `spxCallUpFetcher.ts` | POST `/spx_delivery/admin/call_up_tool/notification/list` (500/página) |
| `spxForwardOrderFetcher.ts` | POST `/api/fleet_order/order/tracking_list/search` (100/página) |
| `spxQueueFetcher.ts` | POST `/api/in-station/dock_management/queue/list` — fila de carregamento ao vivo, situação, mesa |
| `spxAtDetailFetcher.ts` | GET `/spx_delivery/admin/assignment/assignment_task/detail?assignment_task_id=` (concorrência 2) |
| `NoShowReversion/index.tsx:66` | POST `/spx_delivery/admin/assignment/assignment_task/reassign` (gravação; espaçada para não disparar 90309999) |
| `fillRouteDrivers.ts` | Usa o detalhe da AT para preencher o motorista das rotas do turno |

**Persistência** (§5): `localStore.ts` (cadastro), `reportStore.ts`, `routeStore.ts`, `noShowQueueStore.ts`, `queueStore.ts`, `routeHistory.ts`, `diskStore.ts`, `globalConfig.ts`, `sheetsSync.ts` + `syncMerge.ts`, `demoData.ts` (modo demonstração).

**Módulos comuns (fonte única)**: `spxCommon.ts` (`SPX_CREDS_KEY`, `getSpxCreds`/`saveSpxCreds`/`clearSpxCreds`, `spxPostHeaders`), `vehicle.ts` (`normalizeVehicle`, `INTERIOR_CLUSTERS`), `syncKeys.ts` (`LOCAL_ONLY_KEYS`), `csv.ts` (`parseCsv`), `clusterMatch.ts` (`normCluster`), `forwardOrderParser.ts` (`isExcluded`). Mesmos arquivos em `mobile-app/src/lib`.

**Regras puras**: `priorityScore.ts`, `clusterMatch.ts`, `fiorinoOverride.ts`, `crossAnalysis.ts`, `routeHistory.ts` (faturamento).

### 2.4 Comandos
```bash
cd desktop-app && export ASDF_NODEJS_VERSION=24.2.0
npm run dev                                  # app em desenvolvimento
npx tsc -p tsconfig.web.json --noEmit        # typecheck renderer
npx tsc -p tsconfig.node.json --noEmit       # typecheck main/preload
npx vitest run                               # testes (src/__tests__)
```

---

## 3. Mobile (`mobile-app/`)

- Rotas (`src/app`): abas `(tabs)/index` (Atribuição), `callup`, `disponibilidade`, `motoristas`, `mais`; telas `carregamento`, `pacotes`, `volumosos`, `eha`, `ds`, `novatos`, `visao-geral`, `bloqueados`, `config`, `dados`, `motorista/[id]`, `oauthredirect` (retorno do login Google).
- `src/features/noshow/` — lógica de atribuição portada do desktop (`logic.ts`, `useNoShow.ts`, `panels.tsx`).
- `src/lib/` — **cópia das libs do desktop**. Idênticas hoje: `brAssignmentParser, callUpParser, clusterMatch, crossAnalysis, demoData, driverParser, dsCalculator, fiorinoOverride, noShowQueueStore, noshowRouteParser, planilhas, priorityScore, queueStore, routeHistory, routeStore, spxCallUpFetcher, spxForwardOrderFetcher, spxQueueFetcher, threePlParser, types`. Diferem pouco: `diskStore, disponibilidadeReportParser, forwardOrderParser, globalConfig, localStore, queueListParser, reportStore, spxWorkPrefFetcher, workPreferenceParser`; muito: `sheetsSync`. Exclusivas do mobile: `googleAuth.ts`, `storage.ts`, `sync.tsx`, `appData.tsx`, `spxBrAssignmentFetcher.ts`.
  - **Ao mudar uma regra no desktop, replique no mobile** (ou unifique — ponto da análise de otimização).
- `storage.ts`: shim de `localStorage` sobre AsyncStorage (hidrata na abertura, marca chaves "sujas"); `sync.tsx`: envio automático 4 s após mudanças; `appData.tsx`: contexto com dia/turno e DS.
- Login Google: PKCE com Client ID Android (público), redirect `com.googleusercontent.apps.<id>:/oauthredirect`, refresh token no SecureStore.
- Versão em `app.json` + `package.json` (versionCode `1XXYY`, ex.: 1.3.1 → 10301). Build: no Windows, `npm run build:android` (gera projeto e abre o Android Studio). Sem EAS.

---

## 4. Regras de negócio

### 4.1 DS (Desempenho) — `lib/dsCalculator.ts`
- `Media_Performance` = **mediana** das `Performance` do motorista.
- `Nivel_Entrega_Dia` = média por rota: 1,0 se a última entrega foi no mesmo dia da primeira, **0,85** se virou o dia.
- **`DS_Real = Media_Performance × Nivel_Entrega_Dia`** (4 casas).
- Tendência: mediana mensal (×100) → inclinação da regressão; > 0,2 **Melhorando**, < −0,2 **Piorando**, senão Estagnado (precisa ≥ 2 meses).
- Cluster entra nas estatísticas com ≥ 15 rotas; sensível a volume se correlação volume×performance < −0,3.
- **SPR sugerido** (só PM1): faixas de 20 pacotes; maior faixa com performance média ≥ 0,96.
- Início tardio: 1ª entrega do AM às ≥ 12h. Entrega noturna: última entrega entre 0h e 5h.
- Rotatividade: compara 1ª metade × 2ª metade das datas por veículo.
- **Cor do DS em todo o app: < 95% vermelho**, senão verde (`getDsMeta`).
- Datas: parse linha a linha tolerante (`parseFlexibleDate`) — nunca em lote.

### 4.2 Score de prioridade — `lib/priorityScore.ts`
`score = (DS% × 20 + (100 − taxaRecusa%) × 25 + max(0, 100 − noShow×10) × 30) / 75` (pesos em `GlobalConfig.scoreWeights`). Taxa de recusa = recusas ÷ (total − canceladas − pendentes). Desempate: **mais dias sem rota** primeiro (`daysSinceLastRoute`).

### 4.3 Configuração global — `lib/globalConfig.ts` (`spx:global-config`)
- Turno do motorista pelo **horário de início** do slot: AM `05:30/06:00/04:00/05:00`, PM1 `11:15/11:00/12:00/10:00`, PM2 `17:00/16:00/18:00/15:00`.
- Rodízio por dias sem rota: ≥ 8 **ALTA**, ≥ 4 **MÉDIA**, senão BAIXA (sem data = ALTA).
- Também: `hubName`, `downloadsFolder`, `ehaSheetUrl`, `ehaStation`.

### 4.4 Call Up — `lib/callUpParser.ts`
- Status: Accepted, Declined (Timeout é motivo de recusa), Cancelled, Pending. Taxa de aceite exclui canceladas e pendentes.
- **1ª chamada por AT** = linha com menor Trigger Time daquela AT; `finalStatus` = status da chamada mais recente (`isAcceptedInCallUp`).
- `acceptedByDateShift["YYYY-MM-DD|TURNO"]` = quem aceitou (turno pelo slot).
- Dashboard filtra por intervalo de datas (padrão: mês atual); `DateRangePicker` renderizado em portal (zIndex 3000).

### 4.5 Atribuição de rotas — `components/NoShowReversion/index.tsx`
**Veículo** (`normalizeVehicle` → MOTO/FIORINO/VAN/PASSEIO):
- Moto só pega rota de moto; Fiorino não pega rota de moto (`vehicleAllowed`).
- Prioridade: rota de moto → MOTO > PASSEIO > FIORINO; outras → VAN > FIORINO > resto (`vehiclePriority`).
- Novatos: moto ⇔ rota de moto (`novatoVehicleOk`).
- **Override Fiorino**: IDs da planilha de validação (`fiorinoOverride.ts`, chave `spx:fiorino-driver-ids`) viram Fiorino em todo lugar, mesmo cadastrados como Passeio.

**Região** (`lib/clusterMatch.ts`): rota com junção vem como `"A - z; B"`; motorista atende se tem ≥ 1 cluster (modo `all` = todos). Cluster `ALL` = qualquer região. Clusters do interior: lista fixa `INTERIOR_CLUSTERS` (`noshowRouteParser.ts`, duplicada na Atribuição).

**Escolha automática** (`computeEffective` / `getBestCandidate`): rotas com **menos candidatos primeiro**; candidato = não usado + veículo permitido + atende todos os clusters (senão ao menos um); ordem: não bloqueado → prioridade de veículo → score.
**Fila de motoristas**: bloqueados por último → já atribuídos na sessão (FIFO) → score → dias sem rota. Fila do turno em `spx:noshow-queue:TURNO`.
- **Bloqueado** = já tem rota no mesmo turno; **Dobra** = tem rota em outro turno do dia (elegível, sinalizado). Blocklist manual em `spx:noshow-manual-blocks`.
- Rotas mostradas: recusadas/sem resposta no Call Up do turno (+ ATs coladas `spx:noshow-forced`, − ignoradas `spx:noshow-ignored`). Rota ATRIBUIDA recusada volta a disponível **uma vez** por recusa (`spx:noshow-returned`).

**Sub-abas do First Convocation**:
- **Fiorino**: AM com modos obrigatórias / maximizar / só AM; PM1/PM2 só disponíveis ou possibilitar dobras. Rotas que exigem Fiorino = "Tipo de veículo" Fiorino/Van. Fiorinos ordenados por score, depois dias sem rota. Gravação no SPX **não para nas falhas**: envia tudo e, no fim, oferece "↻ Repetir as que falharam" (mudou em `c37861b`, v1.7.1).
- **Novatos**: sugestão por região do Work Preference; log em `spx:novatos-log:DIA:TURNO`.
- **3PL**: rota → transportadora (agência ≠ frota própria) a partir da mensagem (§4.9).
- **Sem motorista**: atribuição rota a rota; "atribuir tudo" guarda falhas, **tenta de novo 3 rodadas no fim** e oferece "↻ Repetir as que falharam".
- **Lote**: cola `AT<tab>driverId`, grava direto no SPX, repete só as falhas.
- **Trocas Fiorino ↔ Passeio** (`VehicleSwap.tsx`): rota volumosa com Passeio × rota menor da mesma região com Fiorino.
- Desfazer última leva (só no app, não no SPX). Report copiável para WhatsApp.

### 4.6 Pacotes em aberto (Forward Order) — `lib/forwardOrderParser.ts`
- Só Delivering e OnHold. Excluídos: `Do not deliver`, `Parcel lost`, `Parcel damaged` e qualquer motivo com "parcel".
- Delivering aparece como "Sem resolução (Delivering)". Dias em aberto pela data do OnHold/Delivering.
- **Crítico: > 5 pacotes** (`CRITICAL_ABOVE`; `withCritical` recalcula relatórios antigos).
- Ação sugerida por motivo: `REASON_ACTION_MAP`. Arquivo grande → `diskStore` (`spx:fwdorder`); no sync é substituído inteiro (não mesclado).

### 4.7 Carregamento — `components/Carregamento/` + `lib/queueListParser.ts`
- **Janelas** por turno (`spx:load-windows:TURNO`): `{startCage, startTime}`; padrão AM `A` às 05:30. Corte por gaiola completa (ex.: AM até D-6, PM1 a partir de D-7).
- Por letra: `startMin` = início da janela + **20 min por letra** após a letra inicial; prazo de chegada `arriveByMin = startMin − 20`.
- **Esperados**: 1 por rota do `routeStore` (motorista atribuído ou override), ATRIBUIDA primeiro; ignora AT repetida e gaiola completa repetida.
- **Chegou** = motorista na fila OU AT da rota na fila → "✅ Chegou" (sem status de prazo).
- **Não chegou**: aguardando → "⚠ Em alerta" (`#f97316`) após o prazo → "🔴 Atrasado" (`#f87171`) a partir do início do carregamento da letra.
- Contagem por letra da rota; fila sem rota esperada conta como "+N sem rota".
- Fila = API SPX (`fetchSpxQueue`) **somada** à fila salva (`spx:queue:DIA:TURNO`), só entradas com AT do turno ou motorista esperado.
- Sem motoristas nas rotas → preenche via SPX uma vez por turno (`ui:carreg-fill:DIA:TURNO` no sessionStorage); botão geral e 🔄 por rota (`refreshOneAt`).
- **Mesas**: vermelho se o motorista foi chamado há ≥ 2 min (`CALL_LIMIT_MIN`). Histórico `spx:dock-history:DIA`.
- **Urgentes** (`Urgentes.tsx`): pacotes EHA + marcados à mão (`spx:urgentes:DIA:TURNO`) destacam a rota.

### 4.7.1 Câmera das mesas — `Carregamento/Camera.tsx` + `lib/dockCamera.ts` + `lib/vehicleDetector.ts` + `lib/yolox.ts`
Objetivo: medir quanto o motorista **realmente** demorou para encostar na mesa depois de chamado, com foto como prova.
- Webcam do computador (`getUserMedia`) → a cada **500 ms** (`DETECT_INTERVAL_MS`) o **YOLOX-nano** (Apache-2.0, `desktop-app/resources/models/yolox_nano.onnx`, 416×416) roda local via `onnxruntime-web` (WASM, 1 thread, ~160 ms/quadro). Classes COCO de veículo: carro, moto, ônibus, caminhão (`VEHICLE_CLASSES`). Retângulo azul + rótulo e confiança no vídeo.
- **Vagas**: desenhadas pelo usuário sobre o vídeo (✏ Editar vagas), em frações da imagem, cada uma ligada a uma mesa escolhida numa lista de **Mesa 1 a Mesa 14** (`DOCK_OPTIONS`; uma vaga por mesa; comparado com a fila por `dockKey`). Veículo está na vaga se o **centro** da caixa cai dentro dela (câmera alta, caixa vaza para a vizinha).
- Estados da vaga (`stepBays`): livre (cinza) → chegando (amarelo) → **ocupada** (verde) após `dwellSec` (padrão 5 s) contínuos → saindo (amarelo) → livre após `leaveSec` (10 s) sem veículo. A hora da chegada é quando o veículo **apareceu**, não quando confirmou.
- **Casamento com o SPX** (`matchCall`): chamada (`calledAt`) mais recente para a mesma mesa entre 2 h antes e 1 min depois da chegada. **Demora = chegada − chamada** (s). Sem chamada: tenta de novo a cada atualização da fila por 30 min; a fila é atualizada a cada 45 s enquanto a câmera roda.
- Atraso: demora ≥ `lateMin` (padrão 5 min) fica vermelho. Histórico do dia ordenado pela maior demora, com foto JPEG de 480 px.
- Configurações (câmera, vagas, confiança mín. 30%, tempos, retenção 30 dias, mostrar pessoas) em `local:dock-cam:config`.
- **Pessoas**: com "Mostrar pessoas", o modelo também marca pessoas (classe COCO 0, retângulo laranja). Só aparecem no vídeo; **não ocupam vaga**. No filtro de sobreposição, pessoa e veículo não se anulam.
- **Planilha a cada 1 min** (`SHEETS_SYNC_MS`, `syncCameraArrivals`): guia `camera-mesas`, uma linha legível por chegada (id, dia, mesa, motorista, id, AT, chamado, chegou, saiu, demora em min/s e os horários em ms). O computador com a câmera ligada **envia** (mantém só os dias da retenção); com a câmera parada, o computador **lê** e mostra o que os outros enviaram. Mescla por `id` (local vence). **A foto não vai para a planilha.**
- Detector lido pelo main (`detector:assets`): a página roda em `file://`, onde `fetch` não lê arquivos.

### 4.8 Outras regras
- **Alertas do perfil** (`crossAnalysis.ts`): vermelho = blocklist SPX, CNH vencida/<30 d, crítico em pacotes, DS < 0,7 e piorando; amarelo = aceite < 50% (≥ 5 chamadas), KYC > 180 d, DS < 0,8, pacote pendente, > 3 timeouts.
- **Faturamento estimado** (`routeHistory.ts`): entregues × R$/pacote + km × R$/km — MOTO 2,25/0,50; PASSEIO 2,35/0,50; FIORINO (e Van) 2,60/0,60; pelo veículo do **cadastro**.
- **Novatos**: 1ª aparição do ID no relatório de resultados dentro do período; meta DS 95%.
- **Volumosos**: rota "carregada" = situação "Saiu" na fila do SPX.
- **EHA**: cada pacote conta uma vez, no dia da última retirada; base atualizada a cada 4h na planilha.
- **Alerta de disponibilidade**: rota atribuída a motorista com status Suspended* / Pre-Suspended / Deactivated.

### 4.9 Mensagem 3PL — `lib/threePlParser.ts`
Linhas `AM`/`PM1`/`PM2` mudam o turno; `"2 Região"` ou `"Região = 2"`; "sem disponibilidade" em qualquer linha = 0 rotas; `ALL/TODAS/QUALQUER…` = qualquer região. Região casada com cluster por normalização sem acento/espaço.

---

## 5. Armazenamento e sincronização

### 5.1 Chaves (localStorage, salvo indicação)
| Chave | Conteúdo |
|---|---|
| `spx:credentials` | **LOCAL_ONLY** — cabeçalhos da sessão SPX. Nunca sincroniza/commita |
| `spx:sheets-config` | LOCAL_ONLY — id da planilha de sync |
| `spx:header` | LOCAL_ONLY — dia/turno selecionados |
| `spx:global-config` | `GlobalConfig` |
| `spx:drivers`, `spx:drivers:meta` | Cadastro de motoristas |
| `spx:workpref`, `spx:callup`, `spx_ds_result` | Relatórios importados |
| `spx:fwdorder` | **Disco** (`diskStore`) — Forward Order |
| `local:ds-routes` | Histórico compacto rota a rota (Novatos) |
| `local:ct:DIA:TURNO` | **Disco** — pacotes CT por rota (mapa) |
| `local:eha-base` | Cache da base EHA |
| `local:dock-cam:config` | Câmera das mesas: câmera, vagas, limites (só neste computador) |
| `local:dock-arrivals:DIA` | **Disco** — chegadas nas mesas com foto; apagado após `retentionDays`; **não sincroniza** |
| `spx:routes:DIA:TURNO`, `spx:overrides:DIA:TURNO` | Rotas do turno e trocas manuais |
| `spx:noshow-queue:TURNO` | Fila de motoristas da Atribuição |
| `spx:noshow-manual-blocks`, `-ignored:*`, `-forced:*`, `-returned:*` | Estado da Atribuição |
| `spx:novatos-log:DIA:TURNO`, `spx:callup-contatados:DIA:TURNO` | Logs |
| `spx:queue:DIA:TURNO`, `spx:load-windows:TURNO`, `spx:dock-history:DIA`, `spx:dock-count` | Carregamento |
| `spx:urgentes:DIA:TURNO` | Pacotes urgentes |
| `spx:routing-sheet-links` | Link da roteirização por dia/turno (`__last`) |
| `spx:fiorino-driver-ids` | Override Fiorino |
| `spx:analytics-filters`, `ui:*` | Preferências de tela (não sincroniza `ui:*`) |
| `demo:active`, `demo:backup` | Modo demonstração |

### 5.2 Sync com Google Sheets — `lib/sheetsLayout.ts` (igual no mobile) + `lib/sheetsSync.ts` + `lib/syncMerge.ts`
- **Uma guia por tipo de dado** (`DATA_TABS` / `tabForKey`): `motoristas` (spx:drivers*, fiorino-ids), `workpref`, `callup` (+ contatados), `pacotes` (spx:fwdorder), `ds` (spx_ds_result, local:ds-routes), `rotas-pacotes` (local:ct:*), `rotas` (routes, overrides, noshow-*, novatos-log, routing-sheet-links), `carregamento` (queue, dock-*, load-windows, urgentes) e **`app-data`** (geral: o resto). Linhas `[key, part, value, exportedAt]`, valor fatiado em **30 000** caracteres (`SHEETS_CHUNK`; limite do Google 50 000).
- **Migração automática**: a guia `app-data` era a guia única. Ao ler, chaves dela que pertencem a outra guia são lidas, mas a cópia da guia própria vence; ao enviar, vão para a guia certa e saem da geral.
- **Leitura**: lista as guias existentes e lê todas numa chamada (`values:batchGet`, `UNFORMATTED_VALUE`).
- **Receber**: mescla (`mergeStored`) — listas unidas pelo 1º campo de identidade (`atId, id, driverId, tn, shipment_id, date, key, cluster, agency, name`); sem identidade fica a lista maior. `REPLACE_KEYS` (`spx:fwdorder`, `local:ds-routes`) = vence o mais novo.
- **Enviar (desktop)**: só regrava as guias que mudaram; cada guia em envios de até **1 000 000** caracteres (`SHEETS_BATCH_CHARS`), **sem limpar antes**, e no fim limpa as linhas que sobraram. Erro numa guia não impede as outras; o resultado lista guias atualizadas e guias com erro (mensagem real do Google, inclusive HTTP 413 "envio grande demais"). Depois relê e confere chave a chave.
- **Mobile** (`syncWithSheets`, automático 4 s após mudanças): lê tudo, aplica, e regrava só as guias das chaves editadas no celular, no mesmo esquema (nunca limpa antes). Até dez/2026 (≤ 1.7.1) o mobile limpava a `app-data` inteira e regravava tudo num envio só — causa provável dos erros e da planilha vazia.
- **Antes de gravar, aumenta a guia** (`ensureGrid`: linhas e colunas via `updateSheetProperties`). O `values.update` do Google não cria linhas: passar da última dá "exceeds grid limits" (caso real: `app-data` com 2 491 linhas, dez/2026).
- Main (`sheets-request`): timeout **90 s**, erro com status HTTP, cria a guia só em gravações (leitura nunca cria), guias conhecidas em cache.
- **Guia `camera-mesas`**: ver §4.7.1.

---

## 6. Backend (`backend/`) — legado

- `main.ts` → `AppModule` (`app.module.ts`): Config, Prisma, PgState, Data, Sync, Telegram, Redis, Sheets, Support, Public, **Import**. Controller único efetivo: **`app.controller.ts`** (rotas `api/*`, `auth/*`, `acess/*`), lógica em **`app.service.ts` (7,5k linhas)**.
- Os módulos `drivers/`, `auth/`, `faq/`, `dashboard/`, `routes-admin/` (rotas repetidas, nunca registrados no `AppModule`) foram removidos em dez/2026. `admin-common` só é usado por `support`.
- `telegram/telegram.controller.ts`: bot para motoristas — menu `1` pegar rota, `2` ajuda (FAQ), `3` rota atual, `4` cancelar, `encerrar`; comandos `/meuchatid`, `/sync`, `/syncdriver`, `/logdiario`. Estado em Postgres (`pg-state/`: sessão, fila, kv, log, lock) e Redis. Mensagens em `telegram.messages.ts`.
- **Google Sheets REMOVIDO do backend (dez/2026).** Os dados entram por **importação de arquivo na tela** — `import/import.controller.ts`: `POST /api/admin/import/routes` (roteirização TSV → tabela Route, extrai **bairro principal** + cidade + veículo) e `POST /api/admin/import/drivers` (perfil TSV → Driver: status/DS/veículo, upsert). Parser espelha o `noshowRouteParser` do desktop-app + lê a coluna **Bairro**.
- `sheets/sheets.service.ts`: virou **shim DB-only** (sem `googleapis`; **não exige credencial Google no boot**). Leituras retornam vazio; as escritas de atribuição gravam **só no Postgres** (`Route.requestedDriverId`) — o bot do Telegram **não escreve mais na planilha**.
- `sync/sync.service.ts`: timer automático **desativado** e os `route.deleteMany({})` protegidos (só apagam/recarregam se houver dados — nunca zeram rotas à toa).
- Prisma (`prisma/schema.prisma`): Driver, DriverAvailability, Route (`bairro`/`cidade` agora populados pela importação), **DriverQueueAvailability (ganhou `bairros[]` e `dobras[]` — a enquete de convocação)**, SyncLog, Hub, Analyst, SupportTicket/Message, AuditLog, SystemConfig, DriverBlocklist, BlockedQueueRequest, FaqItem, Telegram* . Migration `20261230164410_add_bairros_dobras_availability`.
- Env: `PORT, DATABASE_URL, DIRECT_URL, PGHOST, PGPORT, GOOGLE_CLIENT_ID (login admin), SYNC_PASSWORD, PUBLIC_API_URL, NODE_ENV`. **`GOOGLE_CREDENTIALS_B*` e `SHEET_ID` não são mais necessários** (Sheets removido). `backend/credentials/` é gitignored.
- `backend/README.md` é o template padrão do Nest (sem conteúdo do projeto).

### 6.1 Convocação de amanhã — enquete pública (`public/public.controller.ts`)
Fonte de disponibilidade do dia seguinte; **substitui o Work Preference**. Fluxo:
1. Analista importa no dashboard a **roteirização do dia** (gera as rotas + a lista de bairros) e o **perfil de motoristas** (ver import acima).
2. Liga a enquete: flag `system:availability:enabled` (Postgres via RedisService; admin `PUT /api/availability-enabled`).
3. Motorista abre `/disponibilidade` e informa o ID:
   - `GET /api/public/driver/:id` — bloqueia se a enquete está fechada, se o cadastro é **suspenso/deactivated** (`/suspend|deactiv/i` no `status`) ou `spxBlocklisted`, ou se já tem rota ativa; senão devolve DS/score/no-show/recusa e o que já registrou (`existingBairros`/`existingDobras`).
   - `GET /api/public/bairros` — **bairro principal + cidade** (distintos) das rotas importadas; fallback: lista-mestre fixa `BAIRROS` enquanto não houver import.
4. Marca os bairros que vai fazer e, em cada um, se topa **dobrar** (AM + PM). `POST /api/public/availability` `{driverId, bairros[], dobras[]}` → upsert `DriverQueueAvailability` por `{driverId, date}` (fica salva por data).
- Chave de bairro: `"Bairro|Cidade"`, normalizada **NFC** (backend no emitir/gravar/ler + frontend no `keyOf`) para casar acentos; `dobras ⊆ bairros`.

## 7. Frontend (`frontend/`) — legado
Next.js admin. Páginas em `app/dashboard/*` (audit, blocklist, bot-health, drivers, faq, history, metrics, noshow-reversion, overview, profile, route-consult, route-planning, routes, settings, support, sync), `app/login`, `app/disponibilidade` (pública, usa `/api/public/*`). Cliente HTTP em `lib/admin-api.ts`, `lib/support-api.ts`, `lib/api.ts`; auth em `hooks/use-auth.ts`; `lib/mock-data.ts` para dados falsos.
- **`app/disponibilidade`** = enquete de convocação: ID do motorista → card com status/DS/score → bairros (vindos do import) agrupados por cidade, com toggle **Dobrar** por bairro.
- **Dashboard**: card **"Importar arquivos"** (`components/dashboard/import-files.tsx`) sobe a roteirização do dia e o perfil de motoristas (TSV) para `POST /api/admin/import/{routes,drivers}` — substitui o Google Sheets.

---

## 8. Release

**Desktop** (CI publica o instalador Windows):
1. `git fetch` via HTTPS (`git -c credential.helper='!gh auth git-credential' fetch https://github.com/YuriiSouza/wpp_bots.git main`); se o remoto estiver à frente, merge.
2. Versão em `desktop-app/package.json` e nas linhas 1–12 do `package-lock.json`.
3. `bash scripts/check-secrets.sh`, typecheck e testes.
4. Commit (`fix|feat: ...; vX.Y.Z`), tag anotada `vX.Y.Z`, push de main + tag.
5. Workflow `release-desktop.yml` (windows-latest, Node 20): recria `google-oauth.local.json` do secret `GOOGLE_OAUTH_JSON`, `npm run build`, `electron-builder --win --publish always`. Acompanhar com `gh run` (rerun se falhar) e `gh release view vX.Y.Z`.
6. O app avisa a atualização pelo electron-updater.

**Desktop e mobile andam na mesma versão** desde a 1.7.1 (uma release com `.exe` e `.apk`; o APK é gerado no Windows e anexado à release à mão).

**Mobile**: subir `version` + `versionCode` em `app.json`/`package.json`; gerar APK no Windows.

## 9. Segurança (obrigatório)
- **Nunca** commitar credenciais: cookies/cURL do SPX, `google-oauth.local.json`, `mobile-app/service-account.local.json`, `backend/credentials/`, `.env` novo, chaves privadas, tokens.
- Instalar o hook: `cp scripts/check-secrets.sh .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit`.
- `spx:credentials`, `spx:sheets-config`, `spx:header` são LOCAL_ONLY (nunca vão para a planilha).
- Credenciais OAuth nunca devem ser coladas no chat; ficam em arquivos locais/secrets do GitHub.

---

## 10. Onde mexer para…

| Quero mudar… | Arquivo(s) |
|---|---|
| Regra de veículo/região na atribuição | `NoShowReversion/index.tsx` (`vehicleAllowed`, `vehiclePriority`, `getBestCandidate`) + `lib/clusterMatch.ts` + `mobile-app/src/features/noshow/logic.ts` |
| Fórmula do score | `lib/priorityScore.ts` (+ pesos `globalConfig.ts`) |
| Cálculo do DS | `lib/dsCalculator.ts` (+ teste) |
| Status de chegada/janela do carregamento | `Carregamento/index.tsx` (~l.195-215) + `lib/queueListParser.ts` (`windowForLetterMulti`) |
| Gravação de atribuição no SPX / retry | `NoShowReversion/index.tsx` (reassign ~l.60-105, `handleFioAssign`, `assignAll`, `retryFailed`) |
| Novo relatório/upload | parser em `lib/`, card em `App.tsx` (Uploads), store em `reportStore.ts`, padrão em `fileFinder.ts` |
| Nova chamada à API do SPX | novo `lib/spx*Fetcher.ts` usando `spx-post`/`spx-get` e `getSpxCreds()` |
| O que sincroniza / como mescla | `lib/sheetsSync.ts` (`LOCAL_ONLY`, `REPLACE_KEYS`, `EXTRA_KEYS`, `CT_PREFIX`) + `lib/syncMerge.ts` |
| Dado grande que estoura o localStorage | `lib/diskStore.ts` (+ incluir em `DISK_SYNCED` se precisar sincronizar) |
| Crítico de pacotes / motivos excluídos | `lib/forwardOrderParser.ts` (e `spxForwardOrderFetcher.ts`, que repete a lista) |
| Menu/tela nova | `App.tsx` (lista ~l.71 e `section === ...`) + `Tour/steps.ts` |
| Faturamento por veículo | `lib/routeHistory.ts` (`RATES`) |
| IPC / acesso a sistema | `src/main/index.ts` + `src/preload/index.ts` + `env.d.ts` |
| Login Google | desktop `src/main/googleAuth.ts`; mobile `src/lib/googleAuth.ts` + `app/oauthredirect.tsx` |

---

## 11. Camadas e fluxo

### 11.1 Quem importa quem (desktop; o mobile segue o mesmo)
```
src/main  (Node/Electron)  ── IPC ──>  src/preload  ── window.* ──>  src/renderer
renderer: App.tsx → components/<Tela>/ → lib/*   (lib nunca importa components)
lib/spx*Fetcher.ts → window.electron.ipcRenderer.invoke('spx-post'|'spx-get')   (só o main fala com a rede)
lib/sheetsSync.ts, planilhas.ts, fiorinoOverride.ts → invoke('sheets-request')
lib/diskStore.ts → window.diskBridge (IPC síncrono)
```
Regras: o renderer não usa `fetch` direto para SPX/Google (CORS + antirrobô); regra de negócio pura fica em `lib/` (testável com vitest); tela só orquestra. Backend: controller → service → Prisma/Redis/Sheets.

### 11.2 Fluxo de um turno (uso real)
1. **Uploads**: cadastro (`br_driver`), Work Preference (arquivo ou SPX), Call Up, Forward Order, resultados (DS), roteirização do turno (colar TSV ou link da planilha → `spx:routes:DIA:TURNO`).
2. **Atribuição**: rotas recusadas no Call Up + fila do turno → sugestão automática → grava no SPX (`reassign`) → rota vira ATRIBUIDA e o motorista sai da fila.
3. **Carregamento**: fila ao vivo do SPX × rotas esperadas → chegou / em alerta / atrasado; mesas.
4. **Pacotes / Volumosos / EHA**: acompanhamento pós-saída.
5. **Sync**: enviar/receber na planilha `app-data` para outro computador ou o celular.

### 11.3 Modelo de dados principal (desktop/mobile)
- `LocalRoute` (`lib/noshowRouteParser.ts`): `atId`, `gaiola` ("A-15", letra = corredor), `cluster` (pode ter junção com `;`), `requiredVehicleType`/`scheduledVehicle` (MOTO/FIORINO/VAN/PASSEIO), `paradas`, `spr`, `km`, `gg`, `volume` (litros), `ciclo`, `isInterior`, **`status: 'DISPONIVEL' | 'ATRIBUIDA'`**, `assignedDriverId/Name`.
- `QueueDriver` (`lib/noShowQueueStore.ts`): `driverId`, `name`, `vehicleType`, `clusters`, `priorityScore`, `isBlocked`.
- `QueueEntry` (`lib/queueListParser.ts`): chegada, espera, gaiola/letra, AT; da API: `situation: pending|waiting|calling|at-dock|on-hold|done`, `dock`, `calledAt`.
- `StoredDriver` (`lib/localStore.ts`), `DriverAvailability`/`DaySchedule` (`status: available|not_available|pending|no_schedule`), `CallUpAnalysis`, `ForwardOrderAnalysis` (`status: Delivering|OnHold`), `AnalysisResult` (DS, `TrendStatus: Melhorando|Piorando|Estagnado`), `DisponibilidadeDriver` (`DISPONÍVEL|DOBRA|INDISPONÍVEL|BLOQUEADO|URGENTE|OUTRO`).
- Backend (Prisma): `Route.status: DISPONIVEL|ATRIBUIDA|APROVADA|BLOQUEADA|EXPORTADA`; `RouteAssignmentSource: SYNC|MANUAL|TELEGRAM_BOT|WEB`; `AnalystRole: ADMIN|ANALISTA|SUPERVISOR`; tickets `WAITING_ANALYST|IN_PROGRESS|WAITING_DRIVER|CLOSED`. Migrações em `backend/prisma/migrations` (6, última `20260908_add_driver_spx_fields`).
- **Versão de dados salvos**: não há número de versão nas chaves do localStorage; compatibilidade é feita em código (`migrateOldRoutes`, `withCritical`, `diskStore.getRaw` migrando do localStorage). **a verificar** se precisa de versionamento.

### 11.4 Serviços externos
| Serviço | Quem chama | Timeout | Sem rede / erro |
|---|---|---|---|
| SPX (`spx.shopee.com.br`) | `main/index.ts` `spxRequest` | 30 s (GET 15 s) | erro volta à tela; erro de sessão → pedir novo cURL; 90309999 = antirrobô (espaçar chamadas) |
| Google Sheets | `main` `sheets-request` com token do usuário | 90 s | erro com o motivo do Google; guia com erro não impede as outras; nunca limpa antes de gravar |
| Google OAuth | `main/googleAuth.ts` | **a verificar** | login falha com mensagem |
| GitHub Releases | electron-updater | padrão da lib | `updater:error` |
| Webcam | `Carregamento/Camera.tsx` | — | mensagem na tela; detecção 100% local |
| OpenStreetMap (tiles) | `RotaDetalhe`, `ForwardOrder` (Leaflet) | navegador | mapa sem fundo |

## 12. Constantes

| Nome | Valor | Arquivo | Efeito |
|---|---|---|---|
| `CRITICAL_ABOVE` | 5 | `lib/forwardOrderParser.ts` | motorista crítico com > 5 pacotes |
| `EXCLUDED_REASONS` | Do not deliver, Parcel lost, Parcel damaged (+ "parcel") | `forwardOrderParser.ts`, `spxForwardOrderFetcher.ts` | fora da análise de pacotes |
| `DEFAULT_WEIGHTS` / `scoreWeights` | DS 20, recusa 25, no-show 30 | `lib/priorityScore.ts`, `globalConfig.ts` | pesos do score |
| no-show | −10 pts cada | `priorityScore.ts` | componente de no-show |
| `rodizio` | média 4 d, alta 8 d | `globalConfig.ts` | rodízio |
| slope | ±0,2 p.p./mês | `dsCalculator.ts` | Melhorando/Piorando |
| fator dia seguinte | 0,85 | `dsCalculator.ts`, `routeHistory.ts` | DS_Real |
| `minClusterRoutes` | 15 | `dsCalculator.ts` | cluster nas estatísticas/SPR |
| `sprThreshold` / bin | 0,96 / 20 pacotes | `dsCalculator.ts` | SPR sugerido |
| `lateHour` | 12 | `dsCalculator.ts` | início tardio |
| noite | 0h–5h | `dsCalculator.ts` | entrega noturna |
| meta DS | 95% | `getDsMeta`, Novatos | cor vermelha abaixo |
| alertas | DS < 0,7/0,8; aceite < 50% (≥ 5); KYC > 180 d; CNH < 30 d; > 3 timeouts | `lib/crossAnalysis.ts` | nível do perfil |
| `RATES` | MOTO 2,25/0,50; PASSEIO 2,35/0,50; FIORINO 2,60/0,60 (R$/pacote, R$/km) | `lib/routeHistory.ts` | faturamento estimado |
| slot de letra | 20 min | `queueListParser.ts` (`slotMin`) | início por letra e prazo |
| `CALL_LIMIT_MIN` | 2 min | `Carregamento/index.tsx` | mesa em vermelho |
| `DEFAULT_WINDOWS` | AM A 05:30; PM1/PM2 sem hora | `Carregamento/index.tsx` | janelas padrão |
| `SHEETS_CHUNK` | 30 000 caracteres | `lib/sheetsLayout.ts` | fatia por célula |
| `SHEETS_BATCH_CHARS` | 1 000 000 | `lib/sheetsLayout.ts` | tamanho de cada envio |
| `SHEETS_TIMEOUT_MS` / `TIMEOUT_MS` | 90 000 ms | `src/main/index.ts` / mobile `sheetsSync.ts` | chamada ao Google |
| `SHEETS_SYNC_MS` | 60 000 ms | `Carregamento/Camera.tsx` | guia camera-mesas |
| `AUTO_PUSH_DELAY` | 4 000 ms | `mobile-app/src/lib/sync.tsx` | envio automático |
| `DETECT_INTERVAL_MS` | 500 ms | `Carregamento/Camera.tsx` | intervalo entre detecções |
| `QUEUE_REFRESH_MS` | 45 000 ms | `Carregamento/Camera.tsx` | atualização da fila com a câmera ligada |
| `REMATCH_WINDOW_MS` | 30 min | `Carregamento/Camera.tsx` | casar chegada sem chamada |
| `MATCH_BEFORE_MS` / `MATCH_AFTER_MS` | 2 h / 1 min | `lib/dockCamera.ts` | janela da chamada que trouxe o veículo |
| `DEFAULT_CAMERA_CONFIG` | confiança 0,3; parado 5 s; saída 10 s; atraso 5 min; 30 dias | `lib/dockCamera.ts` | padrões da câmera |
| `YOLOX_INPUT` / NMS | 416 px / 0,45 | `lib/yolox.ts` | entrada do modelo / sobreposição |
| `CONCURRENCY` | 2 | `lib/spxAtDetailFetcher.ts` | detalhes de AT em paralelo |
| `PAGE_SIZE` | 500 (WorkPref, CallUp, fila) / 100 (ForwardOrder, BR assignment) | `lib/spx*Fetcher.ts` | paginação SPX |
| timeouts SPX | 30 000 / 15 000 ms | `src/main/index.ts` | POST / GET |
| retries | 3 rodadas (Sem motorista); parar após 2 falhas seguidas (Fiorino) | `NoShowReversion/index.tsx` | gravação no SPX |
| shifts | AM 05:30/06:00/04:00/05:00; PM1 11:15/11:00/12:00/10:00; PM2 17:00/16:00/18:00/15:00 | `globalConfig.ts` | turno pelo início do slot |

## 13. Ferramentas e validação
| Onde | Comando | Quando |
|---|---|---|
| desktop | `npx tsc -p tsconfig.web.json --noEmit && npx tsc -p tsconfig.node.json --noEmit` | toda mudança |
| desktop | `npx vitest run` (testes: `dsCalculator`, `queueListParser`, `threePlParser`) | mudança em `lib/` |
| desktop | `npm run dev` e abrir a tela | mudança visual |
| mobile | `npm run typecheck` e `npm run lint` | toda mudança no mobile |
| backend | `npm run test`, `npm run build` | só se mexer no backend |
| raiz | `bash scripts/check-secrets.sh` | antes de todo commit |
Desktop não tem ESLint configurado (**a verificar**). `mobile-app/CLAUDE.md`/`AGENTS.md` trazem regras do Expo (sempre `npx expo install`, consultar docs da SDK 57).

## 14. Duplicações e pontos de atenção (não corrigidos)
**Duplicações**
Resolvidas em dez/2026 (fonte única nos módulos comuns de §2.3): cabeçalhos/sessão do SPX, `normalizeVehicle`, `INTERIOR_CLUSTERS`, `normCluster`, motivos excluídos de pacotes, `LOCAL_ONLY` (o modo demo agora também preserva `spx:header`), leitores de CSV (`driverParser` e `brAssignmentParser` passaram a tratar aspas escapadas), `DateRangePicker` (Dashboard usa o do CallUp, com o calendário em portal), rotas repetidas do backend.
Pendentes:
1. Cópia desktop ↔ mobile de `lib/` continua (os arquivos estão iguais de novo nos módulos tocados, mas são duas cópias). Unificar exige pacote compartilhado + configurar Metro (`watchFolders`) — **a decidir**. `features/noshow/logic.ts` (mobile) ainda copia regras de `NoShowReversion/index.tsx`.
2. Parse de data `DD-MM-YYYY` em `forwardOrderParser`, `brAssignmentParser`, `globalConfig.calcRodizio`, `priorityScore.daysSinceLastRoute` — formatos de saída diferentes; não unificado.
3. Cabeçalhos da gravação `reassign` (`NoShowReversion`, `features/noshow/logic.ts`) e do detalhe de AT (`spxAtDetailFetcher`, sem `x-sap-*` de propósito) seguem próprios.
4. `Btn/Chip/Modal` locais em várias telas.

**Código morto / desatualizado**
10. `routeStore.migrateOldRoutes` e chaves `spx:noshow-routes-*` (formato antigo) — **a verificar** se ainda há dados nesse formato.
11. `backend/README.md` é o template do Nest; `reportStore` verifica `localStorage` para `forwardOrder`, que agora está em disco (status pode dizer "sem dados" errado — **a verificar**).
12. `computeVehicleConcentration(computeDriverActivity(routes))` recalcula a atividade (já calculada na linha anterior) em `analyzeCSV`.
13. `avgResponseSeconds` no Call Up é média "corrida" `(a+b)/2`, não média real.

**Arquivos grandes demais**: `backend/src/app.service.ts` (7 555), `NoShowReversion/index.tsx` (3 428), `telegram.controller.ts` (2 149), `frontend/.../route-planning/page.tsx` (2 090), `App.tsx` (1 241), `Disponibilidade/index.tsx` (1 009).

**Segurança**
14. `frontend/.env` **está versionado no git** (só variáveis `NEXT_PUBLIC_*`, públicas por natureza, mas contraria a regra de não versionar `.env`).
15. IDs de planilhas Google e Client ID Android estão no código (`fiorinoOverride.ts`, `sheetsSync.ts`, `mobile googleAuth.ts`, `app.json`) — não são segredos, mas identificam recursos; acesso depende do login.
16. `mobile-app/service-account.local.json` existe localmente (gitignored) e o mobile depende de `jsrsasign` — **a verificar** se ainda é usado.
17. `any` em `spxCallUpFetcher`, `spxForwardOrderFetcher`, `spxWorkPrefFetcher`, `spxBrAssignmentFetcher` (dados do SPX sem validação de formato).

**Typecheck do desktop**: `tsconfig.web.json` tem **26 erros antigos** (imports sem uso em `App.tsx`, tipos do Recharts em `Dashboard/charts`, `DriverMeta` etc.). Não é zero; ao validar, conferir que o número não aumentou.

**Câmera das mesas**
- Precisão com a câmera **alta (vista de cima)** não validada: o YOLOX foi treinado com fotos de lado — **a verificar no hub**. O pilar central esconde parte das vagas 9–10.
- O instalador leva o WASM do onnxruntime duas vezes (~15 MB cada): `node_modules/onnxruntime-web/dist` (lido pelo main) e `out/renderer/assets` (emitido pelo Vite).
- Fotos mostram pessoas (motoristas/funcionários): ficam só no disco deste computador (LGPD) e são apagadas após a retenção.

**Sync novo (dez/2026)**
- O APK ≤ 1.7.1 ainda usa a guia única: só enxerga a `app-data` (geral) e, ao editar, limpa e regrava essa guia. Atualizar o celular junto com o desktop.

**Riscos funcionais**
19. Sync mescla listas pelo 1º campo de identidade; dado apagado num computador "volta" ao receber de outro.
20. Chaves de localStorage sem versão de formato.

**Backend sem Google Sheets (dez/2026)**
21. **Migration no prod não é automática**: o start é `node dist/main.js` (sem `prisma migrate deploy`). Antes de subir o backend novo é obrigatório aplicar a migration `20261230164410_add_bairros_dobras_availability`, senão quebra (colunas `bairros`/`dobras` faltando).
22. O bot do Telegram **não grava mais a atribuição na planilha** — só no Postgres (`Route.requestedDriverId`). Confirmar que nada externo ainda lê daquela guia.
23. Telas que liam/escreviam no Sheets degradaram: `runRoutePlanning` não escreve mais a saída em planilha (só retorna no HTTP); mapas/labels de cluster que vinham do Sheets ficam vazios. Esperado — confirmar que não são mais usados.
24. `sheets/sheets.service.ts` é um **shim DB-only** com o nome antigo; renomear classe/módulo é follow-up barato. Credencial dummy do Google pode sair do `.env` local (inócua).

## Apêndice A — Arquivos e linhas

Gerado com `wc -l` em 2026-12-17. O papel de cada arquivo está nas seções 2–7. `frontend/components/ui/*` (shadcn gerado) fica de fora.

**desktop-app/src**

| Arquivo | Linhas |
|---|---|
| `__tests__/dsCalculator.test.ts` | 243 |
| `__tests__/queueListParser.test.ts` | 90 |
| `__tests__/threePlParser.test.ts` | 108 |
| `main/googleAuth.ts` | 242 |
| `main/index.ts` | 331 |
| `preload/index.ts` | 76 |
| `renderer/src/App.tsx` | 1236 |
| `renderer/src/components/AlertaDisponibilidade.tsx` | 75 |
| `renderer/src/components/AlertaPacotes.tsx` | 56 |
| `renderer/src/components/Blocklist/index.tsx` | 441 |
| `renderer/src/components/CallUp/Dashboard.tsx` | 292 |
| `renderer/src/components/CallUp/RiscoRecusa.tsx` | 229 |
| `renderer/src/components/CallUp/index.tsx` | 761 |
| `renderer/src/components/Carregamento/Dashboard.tsx` | 296 |
| `renderer/src/components/Carregamento/Urgentes.tsx` | 143 |
| `renderer/src/components/Carregamento/index.tsx` | 917 |
| `renderer/src/components/Configuracoes/index.tsx` | 324 |
| `renderer/src/components/Dashboard/DSTable.tsx` | 160 |
| `renderer/src/components/Dashboard/SummaryCards.tsx` | 38 |
| `renderer/src/components/Dashboard/charts/ClusterRankChart.tsx` | 43 |
| `renderer/src/components/Dashboard/charts/DSDistributionChart.tsx` | 32 |
| `renderer/src/components/Dashboard/charts/TimelineChart.tsx` | 38 |
| `renderer/src/components/Dashboard/charts/TurnComparisonChart.tsx` | 42 |
| `renderer/src/components/Dashboard/index.tsx` | 439 |
| `renderer/src/components/Disponibilidade/Rotatividade.tsx` | 570 |
| `renderer/src/components/Disponibilidade/index.tsx` | 1009 |
| `renderer/src/components/DriverProfile/index.tsx` | 294 |
| `renderer/src/components/Eha/Dashboard.tsx` | 156 |
| `renderer/src/components/Eha/index.tsx` | 256 |
| `renderer/src/components/FileUpload.tsx` | 128 |
| `renderer/src/components/ForwardOrder/index.tsx` | 922 |
| `renderer/src/components/GlobalHeader/index.tsx` | 127 |
| `renderer/src/components/Motoristas/DriverAlerts.tsx` | 145 |
| `renderer/src/components/Motoristas/DriverImport.tsx` | 109 |
| `renderer/src/components/Motoristas/DriverList.tsx` | 204 |
| `renderer/src/components/Motoristas/DriverStats.tsx` | 211 |
| `renderer/src/components/Motoristas/index.tsx` | 175 |
| `renderer/src/components/NoShowReversion/VehicleSwap.tsx` | 180 |
| `renderer/src/components/NoShowReversion/index.tsx` | 3406 |
| `renderer/src/components/NovatosAnalise/index.tsx` | 518 |
| `renderer/src/components/RotaDetalhe/index.tsx` | 331 |
| `renderer/src/components/Tour/index.tsx` | 143 |
| `renderer/src/components/Tour/steps.ts` | 151 |
| `renderer/src/components/UpdateModal/index.tsx` | 195 |
| `renderer/src/components/VisaoGeral/index.tsx` | 619 |
| `renderer/src/components/Volumosos/index.tsx` | 198 |
| `renderer/src/env.d.ts` | 30 |
| `renderer/src/lib/brAssignmentParser.ts` | 60 |
| `renderer/src/lib/callUpParser.ts` | 446 |
| `renderer/src/lib/clusterMatch.ts` | 15 |
| `renderer/src/lib/crossAnalysis.ts` | 178 |
| `renderer/src/lib/csv.ts` | 27 |
| `renderer/src/lib/demoData.ts` | 264 |
| `renderer/src/lib/diskStore.ts` | 45 |
| `renderer/src/lib/disponibilidadeReportParser.ts` | 111 |
| `renderer/src/lib/driverParser.ts` | 80 |
| `renderer/src/lib/dsCalculator.ts` | 557 |
| `renderer/src/lib/fileFinder.ts` | 40 |
| `renderer/src/lib/fillRouteDrivers.ts` | 30 |
| `renderer/src/lib/fiorinoOverride.ts` | 69 |
| `renderer/src/lib/forwardOrderParser.ts` | 259 |
| `renderer/src/lib/globalConfig.ts` | 83 |
| `renderer/src/lib/localStore.ts` | 84 |
| `renderer/src/lib/noShowQueueStore.ts` | 35 |
| `renderer/src/lib/noshowRouteParser.ts` | 127 |
| `renderer/src/lib/planilhas.ts` | 307 |
| `renderer/src/lib/priorityScore.ts` | 53 |
| `renderer/src/lib/queueListParser.ts` | 231 |
| `renderer/src/lib/queueStore.ts` | 28 |
| `renderer/src/lib/reportStore.ts` | 57 |
| `renderer/src/lib/routeHistory.ts` | 70 |
| `renderer/src/lib/routeStore.ts` | 66 |
| `renderer/src/lib/sheetsSync.ts` | 181 |
| `renderer/src/lib/spxAtDetailFetcher.ts` | 108 |
| `renderer/src/lib/spxCallUpFetcher.ts` | 328 |
| `renderer/src/lib/spxCommon.ts` | 36 |
| `renderer/src/lib/spxCurl.ts` | 50 |
| `renderer/src/lib/spxForwardOrderFetcher.ts` | 220 |
| `renderer/src/lib/spxQueueFetcher.ts` | 117 |
| `renderer/src/lib/spxWorkPrefFetcher.ts` | 154 |
| `renderer/src/lib/syncKeys.ts` | 3 |
| `renderer/src/lib/syncMerge.ts` | 77 |
| `renderer/src/lib/threePlParser.ts` | 125 |
| `renderer/src/lib/types.ts` | 152 |
| `renderer/src/lib/updateChecker.ts` | 3 |
| `renderer/src/lib/vehicle.ts` | 21 |
| `renderer/src/lib/workPreferenceParser.ts` | 150 |
| `renderer/src/main.tsx` | 14 |
| `renderer/src/workers/processor.worker.ts` | 33 |

**mobile-app/src**

| Arquivo | Linhas |
|---|---|
| `app/(tabs)/_layout.tsx` | 31 |
| `app/(tabs)/callup.tsx` | 348 |
| `app/(tabs)/disponibilidade.tsx` | 349 |
| `app/(tabs)/index.tsx` | 514 |
| `app/(tabs)/mais.tsx` | 45 |
| `app/(tabs)/motoristas.tsx` | 207 |
| `app/_layout.tsx` | 58 |
| `app/bloqueados.tsx` | 150 |
| `app/carregamento.tsx` | 317 |
| `app/config.tsx` | 168 |
| `app/dados.tsx` | 70 |
| `app/ds.tsx` | 193 |
| `app/eha.tsx` | 181 |
| `app/motorista/[id].tsx` | 115 |
| `app/novatos.tsx` | 303 |
| `app/oauthredirect.tsx` | 34 |
| `app/pacotes.tsx` | 305 |
| `app/visao-geral.tsx` | 115 |
| `app/volumosos.tsx` | 185 |
| `components/DayBars.tsx` | 25 |
| `components/DayShiftBar.tsx` | 33 |
| `components/HBar.tsx` | 38 |
| `components/driver.ts` | 10 |
| `components/ui.tsx` | 226 |
| `features/noshow/logic.ts` | 192 |
| `features/noshow/panels.tsx` | 440 |
| `features/noshow/useNoShow.ts` | 410 |
| `global.d.ts` | 10 |
| `lib/appData.tsx` | 123 |
| `lib/brAssignmentParser.ts` | 60 |
| `lib/callUpParser.ts` | 446 |
| `lib/clusterMatch.ts` | 15 |
| `lib/crossAnalysis.ts` | 178 |
| `lib/csv.ts` | 27 |
| `lib/demoData.ts` | 264 |
| `lib/diskStore.ts` | 46 |
| `lib/disponibilidadeReportParser.ts` | 109 |
| `lib/driverParser.ts` | 80 |
| `lib/dsCalculator.ts` | 557 |
| `lib/fiorinoOverride.ts` | 69 |
| `lib/forwardOrderParser.ts` | 249 |
| `lib/globalConfig.ts` | 83 |
| `lib/googleAuth.ts` | 146 |
| `lib/localStore.ts` | 74 |
| `lib/noShowQueueStore.ts` | 35 |
| `lib/noshowRouteParser.ts` | 127 |
| `lib/planilhas.ts` | 307 |
| `lib/priorityScore.ts` | 53 |
| `lib/queueListParser.ts` | 231 |
| `lib/queueStore.ts` | 28 |
| `lib/reportStore.ts` | 55 |
| `lib/routeHistory.ts` | 70 |
| `lib/routeStore.ts` | 66 |
| `lib/sheetsSync.ts` | 117 |
| `lib/spxBrAssignmentFetcher.ts` | 80 |
| `lib/spxCallUpFetcher.ts` | 328 |
| `lib/spxCommon.ts` | 36 |
| `lib/spxForwardOrderFetcher.ts` | 220 |
| `lib/spxQueueFetcher.ts` | 117 |
| `lib/spxWorkPrefFetcher.ts` | 153 |
| `lib/storage.ts` | 98 |
| `lib/sync.tsx` | 83 |
| `lib/syncKeys.ts` | 3 |
| `lib/threePlParser.ts` | 125 |
| `lib/types.ts` | 152 |
| `lib/vehicle.ts` | 21 |
| `lib/workPreferenceParser.ts` | 149 |

**backend/src**

| Arquivo | Linhas |
|---|---|
| `admin-common/admin-common.module.ts` | 12 |
| `admin-common/admin-common.service.ts` | 364 |
| `app.controller.spec.ts` | 22 |
| `app.controller.ts` | 488 |
| `app.module.ts` | 34 |
| `app.service.ts` | 7555 |
| `data/data.module.ts` | 13 |
| `data/driver.service.ts` | 11 |
| `data/route.service.ts` | 202 |
| `main.ts` | 12 |
| `pg-state/pg-lock.service.ts` | 68 |
| `pg-state/pg-state.module.ts` | 26 |
| `pg-state/telegram-kv.service.ts` | 55 |
| `pg-state/telegram-log.service.ts` | 34 |
| `pg-state/telegram-queue.service.ts` | 122 |
| `pg-state/telegram-session.service.ts` | 37 |
| `prisma/prisma.module.ts` | 8 |
| `prisma/prisma.service.ts` | 22 |
| `public/public.controller.ts` | 122 |
| `public/public.module.ts` | 10 |
| `redis/redis.module.ts` | 10 |
| `redis/redis.service.ts` | 514 |
| `sheets/sheets.module.ts` | 10 |
| `sheets/sheets.service.ts` | 440 |
| `support/support.controller.ts` | 104 |
| `support/support.module.ts` | 12 |
| `support/support.service.ts` | 460 |
| `sync/sync.module.ts` | 12 |
| `sync/sync.service.ts` | 1088 |
| `telegram/telegram.controller.ts` | 2149 |
| `telegram/telegram.messages.ts` | 175 |
| `telegram/telegram.module.ts` | 18 |
| `telegram/telegram.service.ts` | 20 |
| `telegram/telegram.state.ts` | 35 |
| `utils/normalize-vehicle.ts` | 9 |
| `utils/sort-routes.ts` | 11 |

**backend/prisma**

| Arquivo | Linhas |
|---|---|
| `schema.prisma` | 382 |

**frontend/app**

| Arquivo | Linhas |
|---|---|
| `dashboard/audit/page.tsx` | 143 |
| `dashboard/blocklist/page.tsx` | 511 |
| `dashboard/bot-health/page.tsx` | 316 |
| `dashboard/drivers/page.tsx` | 748 |
| `dashboard/faq/page.tsx` | 277 |
| `dashboard/history/page.tsx` | 195 |
| `dashboard/layout.tsx` | 134 |
| `dashboard/metrics/page.tsx` | 144 |
| `dashboard/noshow-reversion/page.tsx` | 1373 |
| `dashboard/overview/page.tsx` | 181 |
| `dashboard/page.tsx` | 380 |
| `dashboard/profile/page.tsx` | 388 |
| `dashboard/route-consult/page.tsx` | 456 |
| `dashboard/route-planning/page.tsx` | 2090 |
| `dashboard/routes/page.tsx` | 1239 |
| `dashboard/settings/page.tsx` | 793 |
| `dashboard/support/page.tsx` | 603 |
| `dashboard/sync/page.tsx` | 216 |
| `disponibilidade/page.tsx` | 405 |
| `layout.tsx` | 43 |
| `login/page.tsx` | 185 |
| `page.tsx` | 5 |

**frontend/components**

| Arquivo | Linhas |
|---|---|
| `app-sidebar.tsx` | 139 |
| `auth-provider.tsx` | 32 |
| `dashboard/dashboard-charts.tsx` | 377 |
| `dashboard/kpi-cards.tsx` | 87 |
| `page-header.tsx` | 68 |
| `query-provider.tsx` | 22 |
| `route-planning-map.tsx` | 207 |
| `status-badge.tsx` | 29 |
| `theme-provider.tsx` | 11 |

**frontend/lib**

| Arquivo | Linhas |
|---|---|
| `admin-api.ts` | 791 |
| `api.ts` | 34 |
| `mock-data.ts` | 191 |
| `route-window.ts` | 14 |
| `support-api.ts` | 100 |
| `support-types.ts` | 131 |
| `types.ts` | 345 |
| `utils.ts` | 6 |

**frontend/hooks**

| Arquivo | Linhas |
|---|---|
| `use-auth.ts` | 169 |
| `use-mobile.ts` | 19 |
| `use-support-realtime.ts` | 98 |
| `use-toast.ts` | 191 |

**scripts**

| Arquivo | Linhas |
|---|---|
| `check-secrets.sh` | 32 |

**.github**

| Arquivo | Linhas |
|---|---|
| `workflows/release-desktop.yml` | 46 |
