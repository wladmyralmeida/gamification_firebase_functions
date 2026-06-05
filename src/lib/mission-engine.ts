// ════════════════════════════════════════════════════════════════════════
// Engine de missões (puro, sem firebase-admin).
//
// Helpers que recebem um `MissionDoc` (o progresso por usuário) e devolvem
// um NOVO doc — nunca mutam o original (regra de imutabilidade). O caller
// (controller) é dono da transação e dos anchors de idempotência:
//
//   - `applyProgress` apenas calcula o próximo estado; a garantia de
//     "uma vez por evento" vem do anchor stamped no doc de origem pelo
//     controller (ex: `missionCountedAt`), espelhando
//     `onPredictionWriteForMissions` da produção.
//   - `resetDaily` recebe os anchors `now`/`resetsAt` prontos (timestamps
//     opacos) — o engine não fabrica timestamps, mantendo-o determinístico
//     e independente do SDK.
//
// Caps: `applyProgress` clampa `current` ao `target` (não deixa estourar).
// Isto difere do `incrementMissionProgressInTx` da prod (que NÃO clampa, e a
// validação de resgate só checa current>=target). Aqui clampamos no caminho
// puro porque o estado resultante é mais limpo e `isClaimable` continua
// equivalente (current>=target ⇔ current===target após clamp). Documentado
// para o owner: comportamento intencionalmente mais estrito que a prod.
// ════════════════════════════════════════════════════════════════════════

import type { MissionDoc } from '../types';

/**
 * Aplica `by` unidades de progresso a uma missão e devolve um novo doc.
 *
 * - Clampa `current` ao `target` (nunca ultrapassa).
 * - Atualiza `target` para o valor passado (mantém o doc em paridade com a
 *   `MissionDef` corrente caso o catálogo tenha mudado desde a seed).
 * - Carimba `updatedAt` se um anchor for fornecido.
 * - Preserva `id`, `isClaimed`, `resetsAt` — só o progresso muda.
 *
 * Determinístico e idempotente-friendly: chamar com o mesmo doc já no cap
 * devolve um doc equivalente (current permanece no target). O caller garante
 * o "uma vez por evento" via anchor no doc de origem.
 *
 * @param doc       Doc de missão atual.
 * @param by        Quantas unidades incrementar (>= 0 por convenção; valores
 *                  <= 0 são no-op de progresso mas ainda normalizam o doc).
 * @param target    Target corrente (da MissionDef).
 * @param updatedAt Anchor opaco de "última atualização" (ex: serverTimestamp).
 */
export function applyProgress(
  doc: MissionDoc,
  by: number,
  target: number,
  updatedAt?: unknown,
): MissionDoc {
  const increment = by > 0 ? by : 0;
  const nextCurrent = clamp(doc.current + increment, 0, target);

  return {
    ...doc,
    current: nextCurrent,
    target,
    ...(updatedAt !== undefined ? { updatedAt } : {}),
  };
}

/**
 * `true` quando a missão atingiu o alvo e ainda não foi resgatada.
 * Espelha a validação de resgate da prod: `current >= target && !isClaimed`.
 */
export function isClaimable(doc: MissionDoc): boolean {
  return !doc.isClaimed && doc.current >= doc.target;
}

/**
 * Marca a missão como resgatada e devolve um novo doc.
 *
 * Idempotente: se já estava resgatada (`isClaimed === true`), devolve o doc
 * inalterado (mesma referência) — o caller usa o flag `isClaimed` como anchor,
 * exatamente como `creditMissionReward` retorna `{ alreadyClaimed: true }`.
 *
 * NÃO valida `isClaimable` aqui — a decisão de poder resgatar é do caller
 * (que cruza com a recompensa). Este helper só transiciona o flag.
 *
 * @param doc       Doc de missão atual.
 * @param updatedAt Anchor opaco opcional de atualização.
 */
export function claim(doc: MissionDoc, updatedAt?: unknown): MissionDoc {
  if (doc.isClaimed) return doc;
  return {
    ...doc,
    isClaimed: true,
    ...(updatedAt !== undefined ? { updatedAt } : {}),
  };
}

/**
 * Reseta a missão para o início de um novo ciclo diário e devolve novo doc.
 *
 * - Zera `current`.
 * - Limpa `isClaimed`.
 * - Recomputa `target` (em paridade com a MissionDef corrente).
 * - Define `resetsAt` para o anchor `nextResetAt` fornecido (próximo ciclo do
 *   cron) e `updatedAt` para `now`. Ambos são timestamps opacos supridos pelo
 *   caller — o engine nunca fabrica tempo.
 *
 * @param doc         Doc de missão atual.
 * @param now         Anchor "agora" (serverTimestamp) → vira `updatedAt`.
 * @param target      Target corrente (da MissionDef).
 * @param nextResetAt Anchor do próximo reset → vira `resetsAt`.
 */
export function resetDaily(
  doc: MissionDoc,
  now: unknown,
  target: number,
  nextResetAt?: unknown,
): MissionDoc {
  return {
    ...doc,
    current: 0,
    target,
    isClaimed: false,
    resetsAt: nextResetAt,
    updatedAt: now,
  };
}

/** Clampa `value` ao intervalo [min, max]. */
function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}
