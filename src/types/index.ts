// ════════════════════════════════════════════════════════════════════════
// Contratos compartilhados do template de gamificação.
//
// ESTE É O ÚNICO ponto de verdade dos tipos. Todo arquivo downstream
// (config, schema, lib/, controllers/) importa daqui — nunca redefine shapes
// localmente. Mantém os contratos em um único lugar para que a config, o
// schema Zod e os engines puros nunca divirjam.
//
// Convenção: os tipos de *configuração* (o que o host edita) ficam em cima;
// os tipos de *documento Firestore* (o que vive no banco em runtime) ficam
// embaixo, separados por uma faixa. Eles são propositalmente distintos: a
// config descreve o catálogo estático; os docs descrevem o progresso mutável
// por usuário.
// ════════════════════════════════════════════════════════════════════════

// ── Moedas ──────────────────────────────────────────────────────────────

/**
 * Identificador de uma moeda da carteira. É um `string` livre por design: o
 * host define seu próprio conjunto em `currencies.known`. Os literais abaixo
 * são apenas os defaults do World Cup e servem como dica de autocomplete sem
 * travar hosts que usem outros nomes.
 */
export type Currency =
  | 'coins'
  | 'gems'
  | 'predictionPoints'
  | 'xp'
  | (string & {});

/**
 * Catálogo de moedas:
 * - `known`: todas as moedas que a carteira reconhece (inclui `xp`).
 * - `spendable`: subconjunto de `known` que pode ser debitado. `xp` nunca é
 *   gastável (é acumulativo e dirige o nível), então fica fora de `spendable`.
 *
 * Invariante (validado no schema): `spendable ⊆ known`.
 */
export interface CurrencyCatalog {
  known: Currency[];
  spendable: Currency[];
}

/** Saldo inicial creditado na primeira escrita da carteira de um usuário. */
export type WalletSeed = Record<Currency, number>;

// ── Recompensas ─────────────────────────────────────────────────────────

/**
 * Recompensa concedida ao concluir uma missão ou desbloquear uma conquista.
 * Todos os campos são opcionais — uma conquista pode dar só XP, uma missão
 * pode dar XP + coins, etc. Use `extra` para moedas além das três comuns.
 */
export interface RewardSpec {
  /** XP creditado (dirige o nível). Sempre acumulativo, nunca gastável. */
  rewardXp?: number;
  /** Coins creditados. */
  rewardCoins?: number;
  /** Gems creditadas. */
  rewardGems?: number;
  /**
   * Recompensas em moedas arbitrárias, chaveadas por id de moeda. Toda chave
   * precisa existir em `currencies.known` (validado no schema).
   */
  extra?: Partial<Record<Currency, number>>;
}

// ── Catálogo: missões ─────────────────────────────────────────────────────

/**
 * Definição estática de uma missão (diária por convenção). O `target` é
 * quantas vezes a atividade precisa ocorrer antes da missão poder ser
 * resgatada. O progresso por usuário vive em `MissionDoc`, não aqui.
 */
export interface MissionDef {
  /** Id estável e único da missão. Ex: `'daily-predict'`. */
  id: string;
  /** Quantas ocorrências da atividade completam a missão. >= 1. */
  target: number;
  /** XP concedido ao resgatar. */
  rewardXp?: number;
  /** Coins concedidas ao resgatar. */
  rewardCoins?: number;
  /** Gems concedidas ao resgatar. */
  rewardGems?: number;
}

// ── Catálogo: conquistas ──────────────────────────────────────────────────

/**
 * Definição estática de uma conquista.
 *
 * `threshold`:
 * - `null` → conquista de tiro único (1-shot): desbloqueia na primeira
 *   ocorrência da atividade, sem contador.
 * - número → conquista por contagem: desbloqueia quando o contador atinge o
 *   threshold.
 */
export interface AchievementDef {
  /** Id estável e único da conquista. Ex: `'pack-collector'`. */
  id: string;
  /** `null` = 1-shot; número positivo = baseada em contador. */
  threshold: number | null;
  /** XP concedido no desbloqueio. */
  rewardXp?: number;
  /** Coins concedidas no desbloqueio. */
  rewardCoins?: number;
  /** Gems concedidas no desbloqueio. */
  rewardGems?: number;
}

// ── Atividades → triggers ─────────────────────────────────────────────────

/**
 * Tipo de atividade que o app dispara. É um `string` livre: o host define
 * seus próprios tipos como chaves de `activityMap`. Os literais abaixo são os
 * triggers default do World Cup.
 */
export type ActivityType =
  | 'predict'
  | 'openPack'
  | 'trade'
  | 'quiz'
  | 'friendAdded'
  | (string & {});

/**
 * O que uma única ocorrência de uma atividade afeta. Uma atividade pode
 * tocar várias missões e/ou conquistas de uma vez (ex: `openPack` avança a
 * missão diária E duas conquistas por contagem).
 */
export interface ActivityEffect {
  /** Ids de missão a incrementar (+1 progresso cada). */
  missions?: string[];
  /** Ids de conquista a incrementar/desbloquear. */
  achievements?: string[];
}

/**
 * Mapa de atividade → efeitos. A chave é um `ActivityType` (string livre); o
 * host só wira as atividades que usa — não há chaves obrigatórias (ex: uma
 * missão `daily-quiz` pode existir no catálogo sem um trigger correspondente
 * ainda). Todo id de missão ou conquista referenciado precisa existir nos
 * respectivos catálogos — validado no boot via `validateConfig` (a checagem
 * fail-fast do Zod).
 */
export type ActivityMap = Partial<Record<ActivityType, ActivityEffect>>;

// ── Nível / progressão ─────────────────────────────────────────────────────

/**
 * Um degrau da curva de níveis. `minXp` é o XP mínimo (inclusive) para
 * atingir o `level`. A curva precisa começar no nível 1 com `minXp: 0` e ser
 * monotonicamente crescente em ambos os campos (validado no schema).
 */
export interface LevelThreshold {
  level: number;
  minXp: number;
  title: string;
}

// ── Carteira ────────────────────────────────────────────────────────────

/**
 * Como a carteira credita/debita saldos.
 * - `'firestore'`: o engine escreve direto no doc de saldo (`balancePath`).
 *   Self-contained, sem dependências externas.
 * - `'callable'`: o engine delega para outra Cloud Function de carteira (no
 *   mesmo projeto Firebase) — útil quando a carteira já é dona da lógica de
 *   transação/audit. Não fala com nenhuma API externa, logo não há secret.
 */
export type WalletMode = 'firestore' | 'callable';

/**
 * Config da carteira. `balancePath` é relativo ao doc do usuário
 * (`users/{uid}/<balancePath>`). `callableName` só é usado/obrigatório quando
 * `mode === 'callable'`.
 */
export interface WalletConfig {
  mode: WalletMode;
  /** Caminho do doc de saldo, relativo ao doc do usuário. Ex: `'wallet/balance'`. */
  balancePath: string;
  /** Nome da Cloud Function de carteira. Obrigatório quando mode === 'callable'. */
  callableName?: string;
}

// ── Config raiz ───────────────────────────────────────────────────────────

/**
 * Configuração completa do template de gamificação. É o shape que
 * `gamification.config.ts` preenche e que `gamification.config.schema.ts`
 * valida 1:1. ESTE é o contrato canônico — o schema Zod existe para impô-lo
 * em runtime no boot, não para redefini-lo.
 */
export interface GamificationConfig {
  /** Região das Cloud Functions. Ex: `'us-central1'`, `'southamerica-east1'`. */
  region: string;

  /** Catálogo de missões (diárias por convenção). */
  missions: MissionDef[];

  /** Catálogo de conquistas. */
  achievements: AchievementDef[];

  /** Atividade → quais missões/conquistas ela afeta. */
  activityMap: ActivityMap;

  /** Saldo semente da primeira escrita da carteira. */
  walletSeed: WalletSeed;

  /** Moedas conhecidas + gastáveis. */
  currencies: CurrencyCatalog;

  /** Curva de níveis (ordenada por level/minXp ascendente). */
  levelCurve: LevelThreshold[];

  /** Config da carteira (firestore | callable). */
  wallet: WalletConfig;

  /** Schedule do cron de reset diário das missões. Sintaxe App Engine cron. */
  cron: string;

  /** Timezone do cron. Ex: `'America/Sao_Paulo'`. */
  tz: string;
}

// ════════════════════════════════════════════════════════════════════════
// FIRESTORE DOC SHAPES
//
// O que efetivamente vive no banco por usuário. Distinto das *Def acima:
// as Def são o catálogo estático; estes docs são o progresso mutável.
// `unknown` é usado para timestamps porque o Admin SDK injeta
// `FieldValue.serverTimestamp()` (um sentinel), não um `Date` puro.
// ════════════════════════════════════════════════════════════════════════

/**
 * Documento de progresso de missão por usuário.
 * Caminho: `users/{uid}/missions/{missionId}`.
 */
export interface MissionDoc {
  /** Espelha `MissionDef.id`. */
  id: string;
  /** Progresso atual (0..target). */
  current: number;
  /** Espelha `MissionDef.target` no momento da seed (para validar o resgate). */
  target: number;
  /** Se a recompensa já foi resgatada. */
  isClaimed: boolean;
  /** Quando a missão reseta (próximo ciclo do cron). Server timestamp. */
  resetsAt?: unknown;
  /** Server timestamp da última atualização. */
  updatedAt?: unknown;
}

/**
 * Documento de progresso de conquista por usuário.
 * Caminho: `users/{uid}/achievements/{achievementId}`.
 */
export interface AchievementDoc {
  /** Espelha `AchievementDef.id`. */
  id: string;
  /** Contador para conquistas por threshold. Ausente/0 para 1-shot. */
  counter: number;
  /** Se a conquista está desbloqueada. */
  unlocked: boolean;
  /** Server timestamp do desbloqueio. Ausente enquanto bloqueada. */
  unlockedAt?: unknown;
}

/**
 * Documento de saldo da carteira por usuário.
 * Caminho: `users/{uid}/<wallet.balancePath>` (ex: `wallet/balance`).
 * Chaveado por id de moeda; `xp` é incluso aqui.
 */
export type WalletBalanceDoc = Record<Currency, number>;

/**
 * Entrada do audit log de transações da carteira.
 * Caminho: `users/{uid}/wallet_transactions/{txId}`.
 */
export interface WalletTransactionDoc {
  /** Moeda afetada. */
  currency: Currency;
  /** Variação aplicada (positiva = crédito, negativa = débito). */
  delta: number;
  /** Motivo legível por humanos. Ex: `'mission:daily-pack'`. */
  reason: string;
  /** Server timestamp da transação. */
  at?: unknown;
}
