// ════════════════════════════════════════════════════════════════════════
// reportActivity — callable server-authoritative que traduz UMA atividade do
// app (`{ type }`) nos avanços de missão/conquista mapeados, aplicando tudo
// numa ÚNICA transação Firestore.
//
// Fluxo:
//   1. auth + App Check; uid vem do token (nunca do payload).
//   2. `resolveActivity(type)` (lib pura) → quais missões/conquistas afetar,
//      com targets/thresholds já resolvidos do catálogo.
//   3. Transação: lê os docs alvo, aplica `applyProgress` (missões) e
//      `incrementCounter` (conquistas) via os engines puros, e grava.
//
// Idempotência (anchor opcional):
//   O cliente pode passar `eventId` — uma chave de dedupe da ocorrência. Se um
//   anchor `users/{uid}/activity_events/{eventId}` já existir, a transação
//   inteira vira no-op (espelha o anchor stamped-no-doc-de-origem da prod, mas
//   como o callable não tem doc de origem, usamos a chave explícita). Sem
//   `eventId`, a chamada sempre aplica (o caller optou por não deduplicar).
//
// A atividade NÃO credita recompensa aqui — só avança progresso. O resgate
// (crédito na carteira) é explícito via `claimReward`.
// ════════════════════════════════════════════════════════════════════════

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { z } from 'zod';
import type { MissionDoc, AchievementDoc } from '../types';
import { gamificationConfig } from '../config/gamification.config';
import {
  resolveActivity,
  applyProgress,
  incrementCounter,
} from '../lib';
import {
  requireAuthUid,
  userDoc,
  userMissionsCollection,
  userAchievementsCollection,
} from './controller-helpers';

/** Subcoleção de anchors de idempotência de atividades. */
const ACTIVITY_EVENTS_COLLECTION = 'activity_events';

const inputSchema = z.object({
  type: z.string().min(1),
  /** Chave de dedupe opcional da ocorrência (idempotency key). */
  eventId: z.string().min(1).optional(),
});

export const reportActivity = onCall(
  { region: gamificationConfig.region, enforceAppCheck: true },
  async (req) => {
    const uid = requireAuthUid(req);

    const parsed = inputSchema.safeParse(req.data);
    if (!parsed.success) {
      throw new HttpsError('invalid-argument', parsed.error.issues[0].message);
    }
    const { type, eventId } = parsed.data;

    // Resolve (puro) ANTES da transação. Tipo desconhecido / wiring inválido
    // → invalid-argument, não internal.
    let resolved;
    try {
      resolved = resolveActivity(type, gamificationConfig);
    } catch (err) {
      logger.warn('reportActivity unknown/invalid type', { uid, type, err });
      throw new HttpsError(
        'invalid-argument',
        err instanceof Error ? err.message : 'Atividade inválida.',
      );
    }

    const db = getFirestore();
    const missionsRef = userMissionsCollection(uid);
    const achievementsRef = userAchievementsCollection(uid);
    const anchorRef = eventId
      ? userDoc(uid).collection(ACTIVITY_EVENTS_COLLECTION).doc(eventId)
      : null;

    try {
      const outcome = await db.runTransaction(async (tx) => {
        // ── Anchor de idempotência: se já processado, no-op total. ──────
        if (anchorRef) {
          const anchor = await tx.get(anchorRef);
          if (anchor.exists) {
            return { deduped: true, missions: [], achievements: [] };
          }
        }

        // ── READS primeiro (regra do Firestore: todos os gets antes dos
        //    writes na transação). ────────────────────────────────────
        const missionSnaps = await Promise.all(
          resolved.missions.map((m) => tx.get(missionsRef.doc(m.id))),
        );
        const achievementSnaps = await Promise.all(
          resolved.achievements.map((a) => tx.get(achievementsRef.doc(a.id))),
        );

        const updatedMissions: string[] = [];
        const updatedAchievements: string[] = [];

        // ── WRITES: missões ─────────────────────────────────────────────
        resolved.missions.forEach((effect, i) => {
          const ref = missionsRef.doc(effect.id);
          const snap = missionSnaps[i];
          const before: MissionDoc = snap.exists
            ? (snap.data() as MissionDoc)
            : seedMission(effect.id, effect.target);

          const after = applyProgress(
            before,
            effect.by,
            effect.target,
            FieldValue.serverTimestamp(),
          );
          tx.set(ref, after, { merge: true });
          updatedMissions.push(effect.id);
        });

        // ── WRITES: conquistas ──────────────────────────────────────────
        resolved.achievements.forEach((effect, i) => {
          const ref = achievementsRef.doc(effect.id);
          const snap = achievementSnaps[i];
          const before: AchievementDoc = snap.exists
            ? (snap.data() as AchievementDoc)
            : seedAchievement(effect.id);

          const after = incrementCounter(
            before,
            effect.by,
            effect.threshold,
            FieldValue.serverTimestamp(),
          );
          tx.set(ref, after, { merge: true });
          updatedAchievements.push(effect.id);
        });

        // ── Carimba o anchor para deduplicar futuras chamadas. ──────────
        if (anchorRef) {
          tx.set(anchorRef, {
            type,
            at: FieldValue.serverTimestamp(),
          });
        }

        return {
          deduped: false,
          missions: updatedMissions,
          achievements: updatedAchievements,
        };
      });

      return outcome;
    } catch (err) {
      logger.error('reportActivity transaction failed', { uid, type, err });
      throw new HttpsError('internal', 'Falha ao registrar atividade.');
    }
  },
);

/** Doc de missão zerado para o caso de a subcoleção ainda não ter a missão. */
function seedMission(id: string, target: number): MissionDoc {
  return { id, current: 0, target, isClaimed: false };
}

/** Doc de conquista zerado para o caso de ainda não existir. */
function seedAchievement(id: string): AchievementDoc {
  return { id, counter: 0, unlocked: false };
}
