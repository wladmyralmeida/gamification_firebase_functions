# Configuração — referência completa do `gamification.config.ts`

O arquivo `src/config/gamification.config.ts` é o **ÚNICO** ponto de edição do
template. Tudo que varia entre projetos vive aqui. Gamificação **não usa
segredos** (não há API externa); se você adicionar um provedor externo, aí sim
declare o secret via `firebase functions:secrets:set <NOME>`.

A config é validada 1:1 contra o tipo `GamificationConfig` (`src/types/index.ts`)
e contra o schema Zod (`src/config/gamification.config.schema.ts`) no boot. Veja
[Validação](#validação) no fim.

## Campos top-level

| Campo | Tipo | Obrigatório | Descrição |
|---|---|---|---|
| `region` | `string` | sim | Região das Cloud Functions. Ex: `'us-central1'`, `'southamerica-east1'`. **Precisa casar** com a `region` que o cliente passa em `FirebaseFunctions.instanceFor(region: ...)`. Aplicada globalmente via `setGlobalOptions`. |
| `missions` | `MissionDef[]` | sim | Catálogo de missões (diárias por convenção). Veja [`missions`](#missions). |
| `achievements` | `AchievementDef[]` | sim | Catálogo de conquistas. Veja [`achievements`](#achievements). |
| `activityMap` | `Record<string, ActivityEffect>` | sim | Mapa atividade → missões/conquistas afetadas. Veja [`activityMap`](#activitymap). |
| `walletSeed` | `Record<currency, number>` | sim | Saldo inicial creditado na primeira escrita da carteira. Veja [`walletSeed`](#walletseed). |
| `currencies` | `{ known, spendable }` | sim | Catálogo de moedas. Veja [`currencies`](#currencies). |
| `levelCurve` | `LevelThreshold[]` | sim | Curva de níveis derivada por XP. Veja [`levelCurve`](#levelcurve). |
| `wallet` | `WalletConfig` | sim | Modo da carteira (`firestore` \| `callable`) + path do saldo. Veja [`wallet`](#wallet). |
| `cron` | `string` | sim | Schedule do reset diário (sintaxe App Engine cron). Ex: `'every day 03:00'`. |
| `tz` | `string` | sim | Timezone do cron. Ex: `'America/Sao_Paulo'`. |

## `missions`

Catálogo estático de missões. O progresso por usuário vive em
`users/{uid}/missions/{id}` (veja [DATA_MODEL.md](DATA_MODEL.md)), nunca aqui.

```typescript
missions: [
  { id: 'daily-predict', target: 3, rewardXp: 50, rewardCoins: 10 },
]
```

| Campo | Tipo | Obrigatório | Descrição |
|---|---|---|---|
| `id` | `string` (não-vazio) | sim | Id estável e **único** da missão. Vira o doc id em `users/{uid}/missions/{id}`. |
| `target` | `number` (inteiro > 0) | sim | Quantas ocorrências da atividade completam a missão. |
| `rewardXp` | `number` (inteiro >= 0) | não | XP creditado ao resgatar (dirige o nível). |
| `rewardCoins` | `number` (inteiro >= 0) | não | Coins creditadas ao resgatar. |
| `rewardGems` | `number` (inteiro >= 0) | não | Gems creditadas ao resgatar. |

> Toda recompensa é creditada **a partir do catálogo** no servidor (`claimReward`
> lê a `MissionDef`, nunca confia no payload do cliente). Para moedas além de
> coins/gems/xp, veja [Recompensas em moedas arbitrárias](#recompensas-em-moedas-arbitrárias).

## `achievements`

Catálogo de conquistas. Progresso por usuário em `users/{uid}/achievements/{id}`.

```typescript
achievements: [
  { id: 'first-trade',     threshold: null, rewardXp: 25 },  // 1-shot
  { id: 'pack-collector',  threshold: 50,   rewardXp: 50 },  // por contagem
]
```

| Campo | Tipo | Obrigatório | Descrição |
|---|---|---|---|
| `id` | `string` (não-vazio) | sim | Id estável e **único** da conquista. |
| `threshold` | `number` (inteiro > 0) **ou** `null` | sim | `null` → 1-shot (desbloqueia na 1ª ocorrência, sem contador). Número → desbloqueia quando o contador atinge o threshold. |
| `rewardXp` / `rewardCoins` / `rewardGems` | `number` (inteiro >= 0) | não | Recompensas creditadas **automaticamente no desbloqueio** (veja abaixo). Por convenção, conquistas só usam `rewardXp`. |

> **Conquistas creditam no DESBLOQUEIO (auto-credit), missões no RESGATE.**
> Diferente de missões — cujo crédito é explícito via `claimReward` — a conquista
> credita seu `rewardXp` na carteira **no exato momento em que desbloqueia**:
> `reportActivity` detecta a transição `unlocked: false → true` e credita **na
> mesma transação** (saldo + audit `achievement:<id>`). O valor vem **sempre do
> catálogo** (server-authoritative), nunca do payload.
>
> **Idempotência:** o flag `unlocked` é o anchor. Como `incrementCounter` faz
> no-op uma vez desbloqueada, o crédito ocorre **exatamente uma vez** (na
> ocorrência que cruzou o threshold, ou na 1ª para 1-shot). Chamadas seguintes de
> `reportActivity` não re-creditam.
>
> **Requer `wallet.mode: 'firestore'`.** O auto-crédito escreve o saldo dentro da
> transação. No modo `callable`, uma atividade que pode desbloquear conquista faz
> `reportActivity` responder `unimplemented` (não dá para chamar outra Function
> dentro de uma transação) — veja [Modo `callable`](#modo-callable-é-um-stub-explícito).
> Atividades que só tocam missões seguem funcionando em qualquer modo.

## `activityMap`

Mapa de **atividade do jogo → o que ela afeta**. As chaves são tipos de atividade
que o cliente dispara em `reportActivity({ type })`; você só wira as atividades
que usa.

```typescript
activityMap: {
  predict:  { missions: ['daily-predict'] },
  openPack: { missions: ['daily-pack'], achievements: ['pack-collector', 'hundred-stickers'] },
  trade:    { missions: ['daily-trade'], achievements: ['first-trade', 'hundred-stickers'] },
  friendAdded: { achievements: ['social-butterfly'] },
}
```

| Campo | Tipo | Descrição |
|---|---|---|
| `<activity>` | chave `string` | Tipo de atividade. Casa com `reportActivity({ type: '<activity>' })`. |
| `<activity>.missions` | `string[]` | Ids de missão a avançar (+1 cada ocorrência). |
| `<activity>.achievements` | `string[]` | Ids de conquista a incrementar/desbloquear. |

Semântica (espelha o fan-out de produção):
- Uma única atividade pode tocar **várias** missões e/ou conquistas de uma vez.
- Cada ocorrência conta **+1** (`FieldValue.increment(1)`), nunca mais.
- Um `type` **não registrado** no `activityMap` faz `reportActivity` responder
  `invalid-argument` (não no-op silencioso).

**Invariante fail-fast:** todo id referenciado aqui precisa existir em `missions`
ou `achievements`. Isso é validado no boot — referência órfã quebra o deploy.

## `walletSeed`

Saldo inicial creditado na **primeira** escrita da carteira de um usuário.
Chaveado por id de moeda.

```typescript
walletSeed: { coins: 500, gems: 50, predictionPoints: 30, xp: 0 }
```

| Regra | Descrição |
|---|---|
| valores | inteiros >= 0. |
| chaves | toda moeda do seed **precisa** existir em `currencies.known` (validado). |

## `currencies`

Catálogo de moedas que a carteira reconhece.

```typescript
currencies: {
  known:     ['coins', 'gems', 'predictionPoints', 'xp'],
  spendable: ['coins', 'gems', 'predictionPoints'],
}
```

| Campo | Tipo | Descrição |
|---|---|---|
| `known` | `string[]` (>= 1) | Toda moeda reconhecida pela carteira, **incluindo `xp`**. Creditar uma moeda fora de `known` lança erro. |
| `spendable` | `string[]` | Subconjunto debitável. **`xp` nunca entra aqui** (é acumulativo e dirige o nível). Recompensas são sempre créditos, então `spendable` só importa no caminho de débito. |

**Invariante:** `spendable ⊆ known` (validado no boot).

> Aliases legados: `prediction_points` é normalizado para `predictionPoints`
> automaticamente (`normalizeCurrency` em `lib/wallet-adapter.ts`).

## `levelCurve`

Curva de níveis derivada por XP unificado. O nível **não é armazenado** — é
derivado do total de XP via `levelFromXp` (`lib/progression.ts`), o maior degrau
cujo `minXp <= xp`.

```typescript
levelCurve: [
  { level: 1, minXp: 0,    title: 'Novato' },
  { level: 2, minXp: 500,  title: 'Torcedor' },
  { level: 3, minXp: 1200, title: 'Fã' },
]
```

| Campo | Tipo | Descrição |
|---|---|---|
| `level` | `number` (inteiro > 0) | Número do nível. |
| `minXp` | `number` (inteiro >= 0) | XP mínimo (inclusive) para atingir o nível. |
| `title` | `string` (não-vazio) | Rótulo legível do nível (UI). |

**Invariantes (validados no boot):**
- O primeiro degrau **precisa** ser `{ level: 1, minXp: 0 }`.
- `minXp` **estritamente crescente** entre degraus.
- `level` **estritamente crescente** entre degraus.

`levelFromXp` também devolve `progress` (fração [0..1] até o próximo degrau) e
`xpToNext` — use no cliente para a barra de progresso. No degrau máximo,
`progress = 1` e `xpToNext = 0`.

> **Não há campo `xpMultiplier` neste template (multiplicador default = 1, sem
> boost).** O XP creditado é exatamente o `rewardXp` do catálogo. Se você precisar
> de multiplicador (ex: evento de XP em dobro), há dois pontos de extensão
> server-authoritative, ambos puros:
> - **Missões (resgate):** o `RewardSpec` montado em `claimReward`, ou
>   `computeRewardDeltas(reward, currencies)` em `lib/wallet-adapter.ts`.
> - **Conquistas (desbloqueio):** `rewardsForUnlocks(...)` em
>   `lib/reward-on-unlock.ts` já isola o fator em `applyXpMultiplier` (default 1);
>   aplique o boost **só ao `rewardXp`** (não às moedas não-xp). Veja o `TODO(host)`
>   no cabeçalho do arquivo.

## `wallet`

Como a carteira credita saldos.

```typescript
wallet: { mode: 'firestore', balancePath: 'wallet/balance' }
```

| Campo | Tipo | Default | Descrição |
|---|---|---|---|
| `wallet.mode` | `'firestore' \| 'callable'` | — | `firestore`: o engine escreve direto no doc de saldo, na mesma transação do claim (self-contained). `callable`: delega a outra Cloud Function de carteira do **mesmo projeto** (sem API externa, sem secret). |
| `wallet.balancePath` | `string` | `'wallet/balance'` | Path do doc de saldo, **relativo** ao doc do usuário e com número **par** de segmentos (path de documento). Ex: `'wallet/balance'` → `users/{uid}/wallet/balance`. |
| `wallet.callableName` | `string` | — | Nome da Cloud Function de carteira. **Obrigatório quando `mode === 'callable'`** (validado no boot). Ignorado no modo `firestore`. |

### Modo `callable` é um stub explícito

No template, `wallet.mode: 'callable'` faz qualquer caminho que precise creditar
em transação responder `unimplemented` e logar um erro. O motivo: uma Function de
carteira é dona da própria transação/audit, então o crédito não cabe na transação
do template. Isso afeta:
- `claimReward` (resgate de missão) — sempre.
- `reportActivity` (auto-crédito de conquista) — **só** quando a atividade pode
  desbloquear conquista; atividades que só tocam missões seguem funcionando.

Quem adota o modo `callable` deve preencher o branch marcado em
`src/controllers/claim-reward.ts` (e, para conquistas, creditar **após** o commit
da transação de `reportActivity`, em best-effort, tratando a compensação em caso
de falha) — chamando `wallet.callableName`. O modo `firestore` funciona
out-of-the-box, inclusive para o auto-crédito de conquistas.

### Recompensas em moedas arbitrárias

Os campos planos `rewardCoins`/`rewardGems`/`rewardXp` cobrem o caso comum. Para
moedas além dessas, o tipo `RewardSpec` (`src/types/index.ts`) tem `extra`:

```typescript
const reward: RewardSpec = {
  rewardXp: 50,
  extra: { predictionPoints: 10 }, // toda chave precisa estar em currencies.known
};
```

`computeRewardDeltas` soma deltas da mesma moeda e ignora valores ausentes,
zero, negativos ou não-finitos. Os campos `extra` não estão na `MissionDef`/
`AchievementDef` do catálogo por padrão — você os monta no controller se
estender o template.

## Exemplo: jogo em português com nomes diferentes

```typescript
export const gamificationConfig: GamificationConfig = {
  region: 'southamerica-east1',

  missions: [
    { id: 'missao-diaria-jogar', target: 5, rewardXp: 40, rewardCoins: 20 },
    { id: 'missao-diaria-convidar', target: 1, rewardXp: 60 },
  ],

  achievements: [
    { id: 'primeira-vitoria', threshold: null, rewardXp: 30 },
    { id: 'cem-partidas',     threshold: 100,  rewardXp: 200 },
  ],

  activityMap: {
    jogar:    { missions: ['missao-diaria-jogar'], achievements: ['cem-partidas'] },
    vencer:   { achievements: ['primeira-vitoria'] },
    convidar: { missions: ['missao-diaria-convidar'] },
  },

  walletSeed:  { moedas: 200, diamantes: 10, xp: 0 },
  currencies:  { known: ['moedas', 'diamantes', 'xp'], spendable: ['moedas', 'diamantes'] },

  levelCurve: [
    { level: 1, minXp: 0,    title: 'Iniciante' },
    { level: 2, minXp: 1000, title: 'Veterano' },
    { level: 3, minXp: 3000, title: 'Mestre' },
  ],

  wallet: { mode: 'firestore', balancePath: 'carteira/saldo' },

  cron: 'every day 00:00',
  tz:   'America/Sao_Paulo',
};
```

## Validação

Toda a config é validada no boot via Zod (`validateConfig` em `src/index.ts`,
chamado antes de qualquer function ser registrada). Se algo estiver inválido, o
deploy **falha com mensagem clara antes de subir** — não há validação preguiçosa
em runtime.

Além da validação estrutural, o schema cruza invariantes que não cabem num tipo TS:

| Invariante | Mensagem se quebrada |
|---|---|
| ids de missão únicos | `duplicate mission id "..."` |
| ids de conquista únicos | `duplicate achievement id "..."` |
| `activityMap` só referencia ids existentes | `activityMap["..."] references unknown mission/achievement id "..."` |
| `spendable ⊆ known` | `spendable currency "..." is not in currencies.known` |
| `walletSeed ⊆ known` | `walletSeed currency "..." is not in currencies.known` |
| `levelCurve` começa em `{ level: 1, minXp: 0 }` | `levelCurve must start at { level: 1, minXp: 0 }` |
| `levelCurve.minXp`/`.level` estritamente crescentes | `levelCurve.minXp must be strictly increasing (index N)` |
| `wallet.callableName` presente quando `mode === 'callable'` | `wallet.callableName is required when wallet.mode is "callable"` |
