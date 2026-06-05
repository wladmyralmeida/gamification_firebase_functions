// ════════════════════════════════════════════════════════════════════════
// dailyMissionRotation — function agendada (cron) que reseta as missões
// diárias de TODOS os usuários no início de cada ciclo.
//
// Varre a collectionGroup `missions` (toda subcoleção `users/{uid}/missions`)
// e aplica `resetDaily` (lib pura) em cada doc cujo id pertence ao catálogo
// corrente — zera `current`, limpa `isClaimed`, recomputa `target` e carimba
// `resetsAt` para o próximo ciclo + `updatedAt = now`.
//
// Schedule/timezone vêm da config (`cron` / `tz`). Escreve em batches
// chunkados para não estourar o limite de 500 writes por batch.
// ════════════════════════════════════════════════════════════════════════

import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions/v2';
import {
  getFirestore,
  FieldValue,
  type QueryDocumentSnapshot,
} from 'firebase-admin/firestore';
import type { MissionDoc } from '../types';
import { gamificationConfig } from '../config/gamification.config';
import { resetDaily } from '../lib';
import { MISSIONS_COLLECTION } from './controller-helpers';

/** Limite de writes por batch do Firestore. Chunkamos abaixo disso. */
const BATCH_LIMIT = 450;

/** Milissegundos em um dia (próximo reset = agora + 1 dia, aproximado). */
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export const dailyMissionRotation = onSchedule(
  {
    schedule: gamificationConfig.cron,
    timeZone: gamificationConfig.tz,
    region: gamificationConfig.region,
  },
  async () => {
    const db = getFirestore();

    // Targets correntes por id de missão (catálogo é a fonte de verdade).
    const targetById = new Map(
      gamificationConfig.missions.map((m) => [m.id, m.target]),
    );

    // Próximo reset: aproximação +1 dia. O cron é a âncora real de quando o
    // reset roda; `resetsAt` é só uma dica de UI do próximo ciclo.
    const nextResetAt = FieldValue.serverTimestamp();
    const nextResetHint = Date.now() + ONE_DAY_MS;

    const snapshot = await db
      .collectionGroup(MISSIONS_COLLECTION)
      .get();

    let resetCount = 0;
    let skipped = 0;
    const chunks = chunk(snapshot.docs, BATCH_LIMIT);

    for (const docs of chunks) {
      const batch = db.batch();
      let writesInBatch = 0;

      for (const docSnap of docs) {
        const target = targetById.get(docSnap.id);
        // Doc que não pertence ao catálogo atual → não toca (pode ser legado).
        if (target === undefined) {
          skipped++;
          continue;
        }
        const before = docSnap.data() as MissionDoc;
        const after = resetDaily(before, nextResetAt, target, nextResetHint);
        batch.set(docSnap.ref, after, { merge: true });
        writesInBatch++;
        resetCount++;
      }

      if (writesInBatch > 0) {
        await batch.commit();
      }
    }

    logger.info('dailyMissionRotation done', {
      total: snapshot.size,
      reset: resetCount,
      skipped,
    });
  },
);

/** Particiona um array em pedaços de no máximo `size` elementos. */
function chunk(
  docs: QueryDocumentSnapshot[],
  size: number,
): QueryDocumentSnapshot[][] {
  const out: QueryDocumentSnapshot[][] = [];
  for (let i = 0; i < docs.length; i += size) {
    out.push(docs.slice(i, i + size));
  }
  return out;
}
