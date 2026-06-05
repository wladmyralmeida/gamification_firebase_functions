// ════════════════════════════════════════════════════════════════════════
// Engine de conquistas (puro, sem firebase-admin).
//
// Porta de `incrementAchievementCounter` da produção. Devolve sempre um NOVO
// doc — nunca muta. O flag `unlocked` É o anchor de idempotência (não há
// timestamp anchor): uma conquista já desbloqueada faz short-circuit.
//
//   - threshold === null  → 1-shot: desbloqueia na 1ª ocorrência, sem contar.
//   - threshold número    → por contagem: counter += by; desbloqueia quando
//                           counter >= threshold.
//
// Idempotência (espelha a prod):
//   - 1-shot já desbloqueada → no-op (retorna o doc inalterado).
//   - por contagem já desbloqueada → para de incrementar (no-op).
//
// O anchor de timestamp `unlockedAt` é suprido pelo caller (serverTimestamp)
// só na transição de desbloqueio — o engine nunca fabrica tempo.
// ════════════════════════════════════════════════════════════════════════

import type { AchievementDoc } from '../types';

/**
 * Incrementa o contador de uma conquista e devolve um novo doc.
 *
 * @param doc        Doc de conquista atual.
 * @param by         Unidades a incrementar (>= 0; <= 0 normaliza sem contar).
 * @param threshold  `null` = 1-shot; número positivo = baseada em contador.
 * @param unlockedAt Anchor opaco do desbloqueio (ex: serverTimestamp). Só é
 *                   aplicado na transição bloqueada → desbloqueada.
 */
export function incrementCounter(
  doc: AchievementDoc,
  by: number,
  threshold: number | null,
  unlockedAt?: unknown,
): AchievementDoc {
  // Anchor: já desbloqueada → no-op idempotente (qualquer tipo).
  if (doc.unlocked) return doc;

  // 1-shot: desbloqueia direto, sem mexer no contador.
  if (threshold === null) {
    return unlock(doc, unlockedAt);
  }

  // Por contagem: acumula e desbloqueia ao atingir o threshold.
  const increment = by > 0 ? by : 0;
  const nextCounter = doc.counter + increment;

  if (nextCounter >= threshold) {
    return unlock({ ...doc, counter: nextCounter }, unlockedAt);
  }

  return { ...doc, counter: nextCounter };
}

/** `true` quando a conquista está desbloqueada. */
export function isUnlocked(doc: AchievementDoc): boolean {
  return doc.unlocked;
}

/**
 * Transiciona um doc para o estado desbloqueado, carimbando `unlockedAt` se
 * um anchor for fornecido. Helper interno — assume que o caller já decidiu
 * que o desbloqueio deve ocorrer.
 */
function unlock(doc: AchievementDoc, unlockedAt?: unknown): AchievementDoc {
  return {
    ...doc,
    unlocked: true,
    ...(unlockedAt !== undefined ? { unlockedAt } : {}),
  };
}
