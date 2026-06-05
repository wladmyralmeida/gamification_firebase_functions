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
// Recompensa de MISSÃO: NÃO creditada aqui — só avança progresso. O resgate da
// missão (crédito na carteira) é explícito via `claimReward`.
//
// Recompensa de CONQUISTA: creditada AQUI, na MESMA transação, no momento do
// DESBLOQUEIO (transição bloqueada → desbloqueada). A decisão de quanto/qual
// creditar é pura (`rewardsForUnlocks`, lib/reward-on-unlock); este controller
// só executa o crédito via `FirestoreWalletAdapter.creditInTransaction`.
//
//   - Idempotência: como `incrementCounter` faz no-op uma vez `unlocked`, uma
//     conquista já desbloqueada não re-transita → nunca re-credita. Exatamente
//     um crédito por conquista, na ocorrência que cruzou o threshold.
//   - All-reads-before-writes: quando ALGUMA conquista pode desbloquear, o doc
//     de saldo é lido na fase de reads (junto com missões/conquistas), antes de
//     qualquer write — respeitando a regra da transação do Firestore.
//   - Só `wallet.mode === 'firestore'` audo-credita em transação. O modo
//     `callable` não pode chamar outra Function dentro de uma tx, então é
//     rejeitado com erro claro (veja o guard abaixo).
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
  rewardsForUnlocks,
} from '../lib';
import {
  requireAuthUid,
  userDoc,
  userMissionsCollection,
  userAchievementsCollection,
  userWalletBalanceDoc,
} from './controller-helpers';
import { FirestoreWalletAdapter } from './firestore-wallet-adapter';

/** Subcoleção de anchors de idempotência de atividades. */
const ACTIVITY_EVENTS_COLLECTION = 'activity_events';

/** Adapter de carteira (modo firestore) para auto-creditar desbloqueios. */
const walletAdapter = new FirestoreWalletAdapter();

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

    // Esta atividade pode desbloquear conquista? (decide se há crédito e se
    // precisamos ler o saldo na fase de reads.)
    const mayUnlockAchievement = resolved.achievements.length > 0;

    // Guard do modo callable: não dá para chamar outra Function dentro de uma
    // transação, então o auto-crédito de conquista exige `wallet.mode
    // 'firestore'`. Só barramos quando a atividade DE FATO pode creditar (uma
    // atividade que só toca missões segue funcionando em qualquer modo).
    if (mayUnlockAchievement && gamificationConfig.wallet.mode === 'callable') {
      logger.error(
        'reportActivity: auto-crédito de conquista exige wallet.mode "firestore"',
        { uid, type },
      );
      throw new HttpsError(
        'unimplemented',
        'Auto-crédito de conquista ainda não suportado: requer wallet.mode "firestore".',
      );
    }

    const db = getFirestore();
    const missionsRef = userMissionsCollection(uid);
    const achievementsRef = userAchievementsCollection(uid);
    const balanceRef = userWalletBalanceDoc(
      uid,
      gamificationConfig.wallet.balancePath,
    );
    const anchorRef = eventId
      ? userDoc(uid).collection(ACTIVITY_EVENTS_COLLECTION).doc(eventId)
      : null;

    try {
      const outcome = await db.runTransaction(async (tx) => {
        // ── Anchor de idempotência: se já processado, no-op total. ──────
        if (anchorRef) {
          const anchor = await tx.get(anchorRef);
          if (anchor.exists) {
            return { deduped: true, missions: [], achievements: [], unlocked: [] };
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
        // O saldo é lido AGORA (junto dos demais reads) só quando alguma
        // conquista pode desbloquear — assim, se o crédito ocorrer na fase de
        // writes, não violamos a regra all-reads-before-writes. O crédito em si
        // usa `FieldValue.increment` (não depende do valor lido), mas o read
        // ancora a participação do doc de saldo nesta transação.
        if (mayUnlockAchievement) {
          await tx.get(balanceRef);
        }

        const updatedMissions: string[] = [];
        const updatedAchievements: string[] = [];
        // Pares before/after das conquistas processadas, alinhados por índice
        // com `resolved.achievements`, para a decisão pura de crédito.
        const achievementsBefore: AchievementDoc[] = [];
        const achievementsAfter: AchievementDoc[] = [];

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
          achievementsBefore.push(before);
          achievementsAfter.push(after);
        });

        // ── WRITES: crédito no DESBLOQUEIO de conquista ─────────────────
        // Decisão pura: quais conquistas cruzaram locked → unlocked agora.
        // Como `incrementCounter` faz no-op uma vez `unlocked`, isto credita
        // EXATAMENTE uma vez por conquista (na ocorrência do desbloqueio).
        const unlockedNow: string[] = [];
        if (mayUnlockAchievement) {
          const credits = rewardsForUnlocks(
            achievementsBefore,
            achievementsAfter,
            resolved.achievements,
          );
          for (const credit of credits) {
            walletAdapter.creditInTransaction(
              tx,
              uid,
              credit.reward,
              credit.reason,
            );
            unlockedNow.push(credit.achievementId);
          }
        }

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
          // Conquistas que desbloquearam AGORA e tiveram a recompensa creditada.
          unlocked: unlockedNow,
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
