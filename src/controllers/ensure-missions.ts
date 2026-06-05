// ════════════════════════════════════════════════════════════════════════
// ensureMissions — callable idempotente que semeia o catálogo de missões na
// subcoleção do usuário (`users/{uid}/missions/{id}`).
//
// Thin controller: a regra de idempotência mora em `seedMissionsForUser`
// (compartilhada com o trigger de criação de usuário). Aqui só wira o
// callable v2 (auth + App Check), resolve o uid do token e delega.
//
// Server-authoritative: o uid vem SEMPRE de `req.auth`, nunca do payload.
// ════════════════════════════════════════════════════════════════════════

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import { gamificationConfig } from '../config/gamification.config';
import { requireAuthUid } from './controller-helpers';
import { seedMissionsForUser } from './seed-missions';

export const ensureMissions = onCall(
  { region: gamificationConfig.region, enforceAppCheck: true },
  async (req) => {
    const uid = requireAuthUid(req);

    try {
      const result = await seedMissionsForUser(uid);
      return {
        created: result.created,
        skipped: result.skipped,
        total: result.created.length + result.skipped.length,
      };
    } catch (err) {
      logger.error('ensureMissions failed', { uid, err });
      throw new HttpsError('internal', 'Falha ao semear missões.');
    }
  },
);
