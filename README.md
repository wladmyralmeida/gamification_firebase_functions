# Gamification Firebase Functions

Backend **headless e config-driven** de gamificação para qualquer app ou jogo —
missões diárias, conquistas, XP/nível e carteira de moedas — em **Cloud Functions
v2** (TypeScript). Não tem UI, não assume nada do seu domínio: você descreve seu
jogo num **único arquivo de config** e faz deploy. Reusável e plug-and-play.

Sem segredos obrigatórios: gamificação não fala com nenhuma API externa.

## O que é

- **Headless:** só backend. Expõe Cloud Functions; a UI é sua.
- **Config-driven:** todo o comportamento (catálogo de missões/conquistas,
  wiring de atividades, moedas, curva de níveis, carteira, cron) vem de
  `src/config/gamification.config.ts`. É o **único** arquivo que você edita.
- **Server-authoritative:** o cliente reporta atividades e pede resgates; o
  servidor decide progresso e recompensas. O uid vem do token, a recompensa vem
  do catálogo — nunca do payload.
- **Reusável:** os engines (`mission-engine`, `achievement-engine`, `progression`,
  `activity-mapper`, `wallet-adapter`) são funções puras e testadas, sem
  dependência do firebase-admin.

## Quick start

```bash
# 1. Clone como codebase de Functions
git clone https://github.com/<seu-user>/gamification_firebase_functions.git gamification
cd gamification
rm -rf .git && git init
npm install

# 2. Edite a config (ÚNICA edição obrigatória)
$EDITOR src/config/gamification.config.ts
#   → docs/CONFIGURATION.md tem a referência campo-a-campo

# 3. Registre como codebase no firebase.json do host (veja docs/SETUP.md):
#   { "functions": { "source": "gamification", "codebase": "gamification", "runtime": "nodejs20" } }

# 4. Deploy (escopado nesta codebase)
firebase use <seu-projeto>
firebase deploy --only functions:gamification
```

Validação da config roda no boot — config malformada **quebra o deploy** com
mensagem clara, antes de subir.

## Wire contract

5 functions. Os 3 callables exigem **Auth + App Check**; o uid vem sempre do
token, nunca do payload.

| Function | Tipo | Request | Response | O que faz |
|---|---|---|---|---|
| `ensureMissions` | callable | `{}` | `{ created: string[], skipped: string[], total: number }` | Semeia o catálogo de missões em `users/{uid}/missions` (idempotente). |
| `reportActivity` | callable | `{ type: string, eventId?: string }` | `{ deduped: boolean, missions: string[], achievements: string[] }` | Avança missões/conquistas mapeadas para a atividade, numa transação. Não credita — só progride. `eventId` deduplica. |
| `claimReward` | callable | `{ missionId: string }` | `{ alreadyClaimed: boolean, missionId: string, reward?: RewardSpec }` | Resgata uma missão concluída: credita saldo + audit, marca resgatada. Idempotente via `isClaimed`. |
| `dailyMissionRotation` | scheduled (cron) | — | — | Reseta as missões diárias de todos os usuários no ciclo do `cron`/`tz`. |
| `onUserCreated` | blocking auth trigger | — | — | Semeia o catálogo de missões no cadastro (reusa a lógica de `ensureMissions`). |

Erros retornam `HttpsError`: `unauthenticated` (sem token), `invalid-argument`
(payload/`type` inválido), `not-found` (missão inexistente), `failed-precondition`
(missão incompleta / não iniciada), `unimplemented` (`wallet.mode: 'callable'` não
preenchido), `internal` (falha de transação).

## Pré-requisitos

- Projeto Firebase no plano **Blaze** com Cloud Functions ativadas
- **App Check** habilitado (os callables usam `enforceAppCheck`)
- Node.js 20

## Estrutura

```
src/
├── index.ts                          # Bootstrap: initializeApp + validateConfig + re-export
├── config/
│   ├── gamification.config.ts        # ÚNICO ponto de edição do consumidor
│   └── gamification.config.schema.ts # Zod schema + validateConfig (fail-fast no boot)
├── controllers/                      # Cloud Functions (thin) + IO impuro
├── lib/                              # Engines PUROS, testados (sem firebase-admin)
└── types/                           # Contratos canônicos (config + docs Firestore)
tests/                               # Jest unit tests (sem rede)
docs/                                # Documentação
```

## Comandos

| Comando | O que faz |
|---|---|
| `npm test` | Testes unitários dos engines (sem rede) |
| `npm run build` | Compila TS → JS em `lib/` |
| `npm run lint` | `tsc --noEmit` (type check) |
| `npm run serve` | Build + Firebase emulator local |
| `npm run deploy` | Build + `firebase deploy --only functions` |

## Documentação

- [`docs/SETUP.md`](docs/SETUP.md) — clone como template, registrar codebase no
  `firebase.json`, deploy escopado, smoke test
- [`docs/CONFIGURATION.md`](docs/CONFIGURATION.md) — referência campo-a-campo do
  `GamificationConfig` (missões, conquistas, `activityMap`, moedas, `levelCurve`,
  carteira `firestore`/`callable`, ponto de extensão de XP)
- [`docs/DATA_MODEL.md`](docs/DATA_MODEL.md) — shapes dos docs Firestore
  (`missions`, `achievements`, carteira, `wallet_transactions`)
- [`docs/SECURITY.md`](docs/SECURITY.md) — modelo server-authoritative, App Check
  + Auth, regras do Firestore, idempotência, segredos
- [`docs/TROUBLESHOOTING.md`](docs/TROUBLESHOOTING.md) — sintomas comuns →
  diagnóstico

## Licença

MIT — adapte como quiser.
