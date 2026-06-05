// ════════════════════════════════════════════════════════════════════════
// onUserCreated — trigger de criação de usuário (Firebase Auth) que semeia o
// catálogo de missões para todo usuário novo, reaproveitando a MESMA lógica
// idempotente do callable `ensureMissions` (`seedMissionsForUser`).
//
// Usa o blocking trigger v2 `beforeUserCreated` (firebase-functions/v2/identity).
// Semear aqui garante que o usuário já nasce com a subcoleção de missões
// pronta — `ensureMissions` continua existindo como rede de segurança
// idempotente caso o trigger não esteja habilitado no projeto.
//
// Retornamos void (sem `BeforeCreateResponse`): não bloqueamos nem alteramos a
// criação; só fazemos o side-effect de seed. Falhas no seed são logadas e
// engolidas para NÃO impedir o cadastro do usuário — `ensureMissions` recupera.
// ════════════════════════════════════════════════════════════════════════

import { beforeUserCreated } from 'firebase-functions/v2/identity';
import { logger } from 'firebase-functions/v2';
import { gamificationConfig } from '../config/gamification.config';
import { seedMissionsForUser } from './seed-missions';

export const onUserCreated = beforeUserCreated(
  { region: gamificationConfig.region },
  async (event) => {
    const uid = event.data?.uid;
    if (!uid) {
      logger.warn('onUserCreated: evento sem uid; seed pulado');
      return;
    }

    try {
      const result = await seedMissionsForUser(uid);
      logger.info('onUserCreated seeded missions', {
        uid,
        created: result.created.length,
        skipped: result.skipped.length,
      });
    } catch (err) {
      // Nunca bloqueia o cadastro por falha de seed; ensureMissions recupera.
      logger.error('onUserCreated seed failed (não bloqueia o cadastro)', {
        uid,
        err,
      });
    }
  },
);
