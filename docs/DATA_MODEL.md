# Modelo de dados — documentos Firestore

Todo o estado por usuário vive sob `users/{uid}`. Os caminhos de coleção são
**contrato fixo** do template (espelham `src/controllers/controller-helpers.ts`),
exceto o doc de saldo da carteira, cujo path é configurável via
`wallet.balancePath`.

| Caminho | Doc id | O que guarda | Quem escreve |
|---|---|---|---|
| `users/{uid}/missions/{missionId}` | id da missão (`MissionDef.id`) | progresso de uma missão | `ensureMissions`, `reportActivity`, `claimReward`, `dailyMissionRotation`, `onUserCreated` |
| `users/{uid}/achievements/{achievementId}` | id da conquista | progresso/desbloqueio de uma conquista | `reportActivity` |
| `users/{uid}/<wallet.balancePath>` | (path configurável) | saldo da carteira por moeda | `claimReward`, `reportActivity` (crédito de conquista no desbloqueio), qualquer crédito avulso |
| `users/{uid}/wallet_transactions/{txId}` | auto-id | audit log de cada crédito/débito | `claimReward`, `reportActivity` (crédito de conquista no desbloqueio), qualquer crédito avulso |
| `users/{uid}/activity_events/{eventId}` | `eventId` do cliente | anchor de idempotência de atividade | `reportActivity` (só quando `eventId` é passado) |

Os tipos canônicos estão em `src/types/index.ts`. Campos de timestamp são
`unknown` no tipo porque o Admin SDK injeta `FieldValue.serverTimestamp()` (um
sentinel), não um `Date`.

## `users/{uid}/missions/{missionId}` — `MissionDoc`

Progresso de uma missão por usuário. Semeado zerado por `ensureMissions` /
`onUserCreated`, avançado por `reportActivity`, resgatado por `claimReward`,
resetado por `dailyMissionRotation`.

| Campo | Tipo | Descrição |
|---|---|---|
| `id` | `string` | Espelha `MissionDef.id`. |
| `current` | `number` | Progresso atual, **clampado** a `[0, target]` (nunca estoura). |
| `target` | `number` | Espelha `MissionDef.target` no momento da seed/avanço. Recomputado para o valor corrente do catálogo a cada avanço/reset. |
| `isClaimed` | `boolean` | Se a recompensa já foi resgatada. **É o anchor de idempotência** do claim — `claimReward` faz no-op se `true`. |
| `resetsAt` | timestamp (opcional) | Dica de UI de quando a missão reseta (próximo ciclo do cron). Ausente na seed inicial; carimbado por `dailyMissionRotation`. |
| `updatedAt` | timestamp (opcional) | Server timestamp da última atualização. |

**Resgatável quando** `current >= target && !isClaimed` (`isClaimable` em
`lib/mission-engine.ts`).

## `users/{uid}/achievements/{achievementId}` — `AchievementDoc`

Progresso/desbloqueio de uma conquista por usuário. Criado on-demand por
`reportActivity` na primeira ocorrência (não há seed em lote como nas missões).

| Campo | Tipo | Descrição |
|---|---|---|
| `id` | `string` | Espelha `AchievementDef.id`. |
| `counter` | `number` | Contador para conquistas por threshold. Para 1-shot (`threshold: null`), permanece 0 — o desbloqueio não conta. |
| `unlocked` | `boolean` | Se está desbloqueada. **É o anchor de idempotência** — uma vez `true`, novos avanços fazem no-op (não re-incrementa nem re-credita). |
| `unlockedAt` | timestamp (opcional) | Server timestamp do desbloqueio. Ausente enquanto bloqueada. |

Regra de desbloqueio (`incrementCounter` em `lib/achievement-engine.ts`):
- `threshold === null` → desbloqueia na 1ª ocorrência (sem mexer no counter).
- `threshold` número → `counter += 1`; desbloqueia quando `counter >= threshold`.

**Crédito no desbloqueio (auto-credit):** diferente de missões, a conquista
credita seu `rewardXp` na carteira **no momento do desbloqueio** — `reportActivity`
detecta a transição `unlocked: false → true` e credita **na mesma transação**
(saldo + entrada de audit). Como `incrementCounter` faz no-op uma vez `unlocked`,
o crédito ocorre **exatamente uma vez** (na ocorrência que cruzou o threshold, ou
na 1ª para 1-shot); chamadas seguintes não re-creditam. A decisão de quanto/qual
creditar é pura (`rewardsForUnlocks` em `lib/reward-on-unlock.ts`).

> **Só `wallet.mode: 'firestore'`.** O auto-crédito exige escrever o saldo dentro
> da transação. No modo `callable`, `reportActivity` para uma atividade que pode
> desbloquear conquista responde `unimplemented` (não dá para chamar outra
> Function dentro de uma transação). O reason do audit segue o formato
> `achievement:<id>` (veja `wallet_transactions` abaixo).

## `users/{uid}/<wallet.balancePath>` — `WalletBalanceDoc`

Saldo da carteira por usuário. Path configurável (default `wallet/balance` →
`users/{uid}/wallet/balance`). É um mapa **chaveado por id de moeda**, incluindo
`xp`.

| Campo | Tipo | Descrição |
|---|---|---|
| `<currency>` | `number` | Saldo da moeda. Uma chave por moeda em `currencies.known`. Ex: `coins`, `gems`, `predictionPoints`, `xp`. |

Notas:
- Créditos usam `FieldValue.increment(delta)` com `merge: true` — criam o doc no
  primeiro crédito sem apagar outras moedas, e são atômicos sem precisar ler o
  saldo antes.
- O nível **não vive aqui**. É derivado de `xp` via `levelFromXp` (puro,
  determinístico) — calcule no cliente ou numa função de leitura.
- `walletSeed` da config define o saldo inicial; o template credita esse seed na
  primeira escrita da carteira.

## `users/{uid}/wallet_transactions/{txId}` — `WalletTransactionDoc`

Audit log append-only: **uma entrada por moeda creditada/debitada**. Doc id é
auto-gerado.

| Campo | Tipo | Descrição |
|---|---|---|
| `currency` | `string` | Moeda afetada. |
| `delta` | `number` | Variação aplicada (positiva = crédito, negativa = débito). |
| `reason` | `string` | Motivo legível. Formato por origem: `mission:<id>` (resgate de missão via `claimReward`) ou `achievement:<id>` (desbloqueio de conquista via `reportActivity`). Ex: `'mission:daily-pack'`, `'achievement:first-trade'`. |
| `at` | timestamp | Server timestamp da transação. |

Um crédito que afeta XP **e** coins gera **duas** entradas (uma por moeda),
ambas com o mesmo `reason`, dentro da mesma transação. Conquistas só dão `xp`
por convenção → uma entrada `achievement:<id>` por desbloqueio.

## `users/{uid}/activity_events/{eventId}` — anchor de idempotência

Só existe quando o cliente passa `eventId` em `reportActivity`. É um anchor de
dedupe: se o doc `{eventId}` já existir, a transação inteira de `reportActivity`
vira no-op (`{ deduped: true }`).

| Campo | Tipo | Descrição |
|---|---|---|
| `type` | `string` | Tipo de atividade que criou o anchor. |
| `at` | timestamp | Server timestamp do processamento. |

Sem `eventId`, a chamada sempre aplica — o cliente optou por não deduplicar.

## Relação config ↔ docs

| Config (catálogo estático) | Doc Firestore (progresso mutável) |
|---|---|
| `missions[].id`, `.target`, `.reward*` | `missions/{id}` (`current`, `isClaimed`, ...) |
| `achievements[].id`, `.threshold`, `.reward*` | `achievements/{id}` (`counter`, `unlocked`, ...) |
| `walletSeed`, `currencies.known` | `<balancePath>` (saldo por moeda) |
| `levelCurve` | derivado de `xp` em runtime (não armazenado) |

A config descreve **o catálogo**; os docs descrevem **o progresso por usuário**.
Eles são propositalmente distintos e nunca compartilham shape.
