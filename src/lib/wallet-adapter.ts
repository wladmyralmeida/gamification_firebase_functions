// ════════════════════════════════════════════════════════════════════════
// Carteira: interface do adapter + matemática pura de deltas.
//
// A IMPLEMENTAÇÃO (firestore | callable) vive em controllers/ — ela depende
// do firebase-admin (transações, serverTimestamp, audit log). AQUI ficam só:
//
//   1) `WalletAdapter`: o contrato que o controller implementa, para o
//      restante do código (engines / orquestração) depender de uma abstração,
//      não do SDK (Repository/Adapter pattern).
//   2) `computeRewardDeltas`: converte um `RewardSpec` na lista normalizada de
//      `{ currency, delta }` a creditar, respeitando known + xp e normalizando
//      nomes de moeda. PURO — testável sem Firebase.
//
// Regras de moeda (espelham KNOWN/SPENDABLE/xpField da prod):
//   - `known`     = todas as moedas reconhecidas (inclui `xp`).
//   - `spendable` = subconjunto debitável; `xp` nunca é gastável.
//   - Recompensas são SEMPRE créditos (delta > 0), então `spendable` não as
//     gateia — qualquer moeda `known` pode ser creditada, inclusive `xp`.
//     `spendable` só importa no caminho de débito (no controller).
//   - Moeda fora de `known` → throw (wiring incorreto; pego no boot por
//     validateConfig, com rede de segurança aqui).
// ════════════════════════════════════════════════════════════════════════

import type { Currency, CurrencyCatalog, RewardSpec } from '../types';

/** Campo de XP. Conhecido, acumulativo, nunca gastável. */
export const XP_FIELD: Currency = 'xp';

/**
 * Mapa de normalização de nomes legados de moeda → canônico. Porta de
 * `normalizeCurrency` da prod (`prediction_points` → `predictionPoints`).
 */
const CURRENCY_ALIASES: Record<string, Currency> = {
  prediction_points: 'predictionPoints',
};

/** Um crédito/débito normalizado a aplicar na carteira. */
export interface WalletDelta {
  currency: Currency;
  /** Variação (positiva = crédito; negativa = débito). */
  delta: number;
}

/**
 * Contrato da carteira. O controller fornece a implementação concreta
 * (firestore escreve no doc de saldo; callable delega a outra Cloud Function).
 * O resto do sistema credita recompensas através desta abstração.
 */
export interface WalletAdapter {
  /**
   * Credita as recompensas de `rewards` na carteira de `uid`, anexando uma
   * entrada de audit com `reason`. Idempotência/transação são responsabilidade
   * da implementação.
   */
  credit(uid: string, rewards: RewardSpec, reason: string): Promise<void>;
}

/**
 * Normaliza um id de moeda (resolve aliases legados). Não valida pertença a
 * `known` — isso é feito por `computeRewardDeltas`.
 */
export function normalizeCurrency(currency: string): Currency {
  return CURRENCY_ALIASES[currency] ?? currency;
}

/**
 * Converte um `RewardSpec` na lista de deltas de crédito normalizados.
 *
 * - `rewardXp` → moeda `xp` (sempre permitida se `xp` ∈ known).
 * - `rewardCoins` → `coins`; `rewardGems` → `gems`.
 * - `extra` → cada par moeda/valor, com nome normalizado.
 * - Valores ausentes, zero, negativos ou não-finitos são ignorados
 *   (recompensa só credita; nunca emite delta <= 0).
 * - Toda moeda resultante precisa existir em `currencies.known` — senão throw.
 * - Deltas da mesma moeda são SOMADOS (ex: `rewardCoins` + `extra.coins`),
 *   produzindo uma entrada única por moeda. Ordem estável: xp, coins, gems,
 *   depois as de `extra` na ordem de inserção.
 *
 * PURO e determinístico. Não muta a entrada.
 *
 * @param spec       Recompensa a creditar.
 * @param currencies Catálogo de moedas (known/spendable).
 * @throws Error se alguma moeda não estiver em `known`.
 */
export function computeRewardDeltas(
  spec: RewardSpec,
  currencies: CurrencyCatalog,
): WalletDelta[] {
  const known = new Set<string>(currencies.known);
  // Acumula por moeda preservando ordem de primeira aparição.
  const order: Currency[] = [];
  const totals = new Map<Currency, number>();

  const add = (rawCurrency: string, amount: number | undefined): void => {
    if (amount === undefined || !Number.isFinite(amount) || amount <= 0) return;
    const currency = normalizeCurrency(rawCurrency);
    if (!known.has(currency)) {
      throw new Error(
        `reward currency "${currency}" is not in currencies.known`,
      );
    }
    if (!totals.has(currency)) order.push(currency);
    totals.set(currency, (totals.get(currency) ?? 0) + amount);
  };

  add(XP_FIELD, spec.rewardXp);
  add('coins', spec.rewardCoins);
  add('gems', spec.rewardGems);

  for (const [currency, amount] of Object.entries(spec.extra ?? {})) {
    add(currency, amount);
  }

  return order.map((currency) => ({
    currency,
    delta: totals.get(currency) as number,
  }));
}
