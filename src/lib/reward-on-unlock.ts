// ════════════════════════════════════════════════════════════════════════
// Decisão de crédito no desbloqueio de conquista (pura, sem firebase-admin).
//
// Conquistas creditam seu `rewardXp` na carteira NO MOMENTO em que desbloqueiam
// (transição bloqueada → desbloqueada) — diferente de missões, cujo resgate é
// explícito via `claimReward`. Esta função decide, dado o par before/after de
// cada conquista processada numa atividade, QUAIS créditos aplicar e com qual
// `reason`.
//
// É a peça que mantém o controller fino e o crédito testável sem emulador: o
// controller só executa as transações; QUEM credita / QUANTO é decidido aqui.
//
// Idempotência (mesma garantia do achievement-engine):
//   - Só credita na TRANSIÇÃO `before.unlocked === false && after.unlocked
//     === true`. Como `incrementCounter` faz no-op uma vez `unlocked`, uma
//     conquista já desbloqueada produz `before.unlocked === after.unlocked
//     === true` → SEM crédito. Logo, exatamente um crédito por conquista, na
//     ocorrência que cruzou o threshold (ou na 1ª, para 1-shot).
//
// Multiplicador de XP:
//   Default = 1 (sem boost). O template credita exatamente o `rewardXp` do
//   catálogo. TODO(host): se precisar de evento de XP em dobro, aplique o fator
//   ao `reward.rewardXp` aqui (ou em `computeRewardDeltas`) — server-authoritative.
//   NÃO multiplicar moedas não-xp (conquistas só dão xp por convenção).
// ════════════════════════════════════════════════════════════════════════

import type { AchievementDoc, RewardSpec } from '../types';
import type { ResolvedAchievementEffect } from './activity-mapper';

/** Multiplicador de XP default: 1 (sem boost). Ponto de extensão do host. */
export const DEFAULT_XP_MULTIPLIER = 1;

/** Um crédito a aplicar na carteira por uma conquista recém-desbloqueada. */
export interface UnlockReward {
  /** Id da conquista que desbloqueou. */
  achievementId: string;
  /** Recompensa a creditar (do catálogo). */
  reward: RewardSpec;
  /** Motivo do audit log. Formato: `achievement:<id>`. */
  reason: string;
}

/** Prefixo do `reason` no audit log de um crédito de conquista. */
const ACHIEVEMENT_REASON_PREFIX = 'achievement';

/** Monta o `reason` canônico de um crédito de conquista. */
export function achievementReason(id: string): string {
  return `${ACHIEVEMENT_REASON_PREFIX}:${id}`;
}

/**
 * Decide quais conquistas, dentre as processadas nesta atividade, acabaram de
 * desbloquear e portanto devem creditar sua recompensa na carteira.
 *
 * Pareia, por índice, os docs ANTES (`beforeDocs`) e DEPOIS (`afterDocs`) do
 * `incrementCounter`, com o efeito resolvido correspondente (`effects`, que
 * carrega o `reward` do catálogo). As três listas precisam estar alinhadas por
 * índice — o controller as constrói juntas.
 *
 * Só emite um `UnlockReward` na TRANSIÇÃO bloqueada → desbloqueada. Conquistas
 * que já estavam desbloqueadas (no-op do engine) ou que ainda não atingiram o
 * threshold não geram crédito.
 *
 * PURO e determinístico. Não muta as entradas.
 *
 * @param beforeDocs Docs de conquista ANTES do incremento (alinhado por índice).
 * @param afterDocs  Docs de conquista DEPOIS do incremento (alinhado por índice).
 * @param effects    Efeitos resolvidos (carregam o `reward`; alinhado por índice).
 * @throws Error se as três listas não tiverem o mesmo comprimento (wiring bug).
 */
export function rewardsForUnlocks(
  beforeDocs: AchievementDoc[],
  afterDocs: AchievementDoc[],
  effects: ResolvedAchievementEffect[],
): UnlockReward[] {
  if (
    beforeDocs.length !== afterDocs.length ||
    afterDocs.length !== effects.length
  ) {
    throw new Error(
      'rewardsForUnlocks: beforeDocs, afterDocs and effects must be aligned by index',
    );
  }

  const out: UnlockReward[] = [];
  for (let i = 0; i < effects.length; i++) {
    const before = beforeDocs[i];
    const after = afterDocs[i];
    // A transição é o anchor: só creditamos quando cruza locked → unlocked.
    if (before.unlocked === false && after.unlocked === true) {
      out.push({
        achievementId: effects[i].id,
        reward: applyXpMultiplier(effects[i].reward, DEFAULT_XP_MULTIPLIER),
        reason: achievementReason(effects[i].id),
      });
    }
  }
  return out;
}

/**
 * Aplica o multiplicador SOMENTE ao XP (moedas não-xp passam intactas). Com o
 * default 1, devolve o reward inalterado. Ponto de extensão para eventos de XP
 * em dobro — mantém o crédito server-authoritative.
 */
function applyXpMultiplier(reward: RewardSpec, multiplier: number): RewardSpec {
  if (multiplier === 1 || reward.rewardXp === undefined) return reward;
  return { ...reward, rewardXp: reward.rewardXp * multiplier };
}
