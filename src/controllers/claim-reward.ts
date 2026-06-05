// ════════════════════════════════════════════════════════════════════════
// claimReward — callable que resgata a recompensa de uma missão concluída.
//
// Server-authoritative e idempotente. TUDO num único commit atômico:
//   1. lê o doc da missão dentro da transação;
//   2. valida que é resgatável (`isClaimable`: current >= target && !isClaimed);
//   3. credita a recompensa via FirestoreWalletAdapter.creditInTransaction
//      (escreve saldo + audit log);
//   4. marca a missão como resgatada (`claim`).
//
// Idempotência: se a missão já estava resgatada (`isClaimed`), a transação
// retorna `{ alreadyClaimed: true }` SEM creditar de novo — o flag `isClaimed`
// é o anchor (espelha `creditMissionReward` da prod).
//
// Modo da carteira:
//   - `firestore` (default) → credita direto via o adapter, na mesma transação.
//   - `callable`            → delega a outra Cloud Function de carteira. NÃO
//     implementado neste template (stub explícito): a Function de carteira é
//     dona da própria transação/audit, então o crédito não cabe nesta
//     transação. Quem adotar o modo `callable` deve preencher o branch abaixo
//     chamando sua function (ex: via httpsCallable interno) APÓS marcar o
//     resgate, tratando a compensação em caso de falha.
// ════════════════════════════════════════════════════════════════════════

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { z } from 'zod';
import type { MissionDoc, RewardSpec } from '../types';
import { gamificationConfig } from '../config/gamification.config';
import { isClaimable, claim } from '../lib';
import { requireAuthUid, userMissionsCollection } from './controller-helpers';
import { FirestoreWalletAdapter } from './firestore-wallet-adapter';

const inputSchema = z.object({
  missionId: z.string().min(1),
});

const walletAdapter = new FirestoreWalletAdapter();

export const claimReward = onCall(
  { region: gamificationConfig.region, enforceAppCheck: true },
  async (req) => {
    const uid = requireAuthUid(req);

    const parsed = inputSchema.safeParse(req.data);
    if (!parsed.success) {
      throw new HttpsError('invalid-argument', parsed.error.issues[0].message);
    }
    const { missionId } = parsed.data;

    // O reward vem do CATÁLOGO (server-authoritative), nunca do payload.
    const def = gamificationConfig.missions.find((m) => m.id === missionId);
    if (!def) {
      throw new HttpsError('not-found', `Missão "${missionId}" não existe.`);
    }
    const reward: RewardSpec = {
      rewardXp: def.rewardXp,
      rewardCoins: def.rewardCoins,
      rewardGems: def.rewardGems,
    };

    if (gamificationConfig.wallet.mode === 'callable') {
      // ── STUB: modo callable não implementado neste template. ──────────
      // Veja o cabeçalho do arquivo. Implemente chamando
      // `gamificationConfig.wallet.callableName` aqui.
      logger.error('claimReward: wallet.mode "callable" não implementado', {
        uid,
        missionId,
      });
      throw new HttpsError(
        'unimplemented',
        'Modo de carteira "callable" não implementado neste template.',
      );
    }

    const db = getFirestore();
    const missionRef = userMissionsCollection(uid).doc(missionId);

    try {
      const result = await db.runTransaction(async (tx) => {
        const snap = await tx.get(missionRef);
        if (!snap.exists) {
          throw new HttpsError(
            'failed-precondition',
            'Missão ainda não foi iniciada.',
          );
        }
        const before = snap.data() as MissionDoc;

        // Anchor de idempotência: já resgatada → no-op (não credita de novo).
        if (before.isClaimed) {
          return { alreadyClaimed: true, missionId };
        }

        if (!isClaimable(before)) {
          throw new HttpsError(
            'failed-precondition',
            'Missão ainda não está completa.',
          );
        }

        // Credita + audit DENTRO desta transação (atômico com o claim).
        walletAdapter.creditInTransaction(
          tx,
          uid,
          reward,
          `mission:${missionId}`,
        );

        // Marca resgatada (puro) e grava.
        const after = claim(before, FieldValue.serverTimestamp());
        tx.set(missionRef, after, { merge: true });

        return { alreadyClaimed: false, missionId, reward };
      });

      return result;
    } catch (err) {
      if (err instanceof HttpsError) throw err;
      logger.error('claimReward transaction failed', { uid, missionId, err });
      throw new HttpsError('internal', 'Falha ao resgatar recompensa.');
    }
  },
);
