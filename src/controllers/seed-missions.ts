// ════════════════════════════════════════════════════════════════════════
// Lógica de seed de missões (impura — escreve Firestore) compartilhada.
//
// Extraída para um módulo próprio porque DOIS controllers a reaproveitam: o
// callable `ensureMissions` e o trigger `on-user-created`. Mantém a regra de
// idempotência num único lugar (DRY): só cria docs de missão AUSENTES, nunca
// sobrescreve o progresso de quem já tem a missão semeada.
// ════════════════════════════════════════════════════════════════════════

import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import type { MissionDef, MissionDoc } from '../types';
import { gamificationConfig } from '../config/gamification.config';
import { userMissionsCollection } from './controller-helpers';

/** Resultado do seed: quantas missões foram criadas vs. já existentes. */
export interface SeedResult {
  /** Ids de missão criados nesta chamada (estavam ausentes). */
  created: string[];
  /** Ids de missão que já existiam (no-op idempotente). */
  skipped: string[];
}

/**
 * Semeia as missões do catálogo (`config.missions`) na subcoleção do usuário,
 * de forma idempotente: lê quais já existem e cria APENAS as ausentes num
 * único batch. Chamar repetidamente é seguro — docs existentes ficam intactos
 * (preserva `current`/`isClaimed`).
 *
 * O `resetsAt` da seed inicial fica indefinido; é o cron diário
 * (`dailyMissionRotation`) que carimba o próximo ciclo. A seed só estabelece
 * o estado zerado.
 *
 * @param uid Usuário cuja subcoleção de missões será semeada.
 * @returns Quais ids foram criados vs. pulados.
 */
export async function seedMissionsForUser(uid: string): Promise<SeedResult> {
  const catalog = gamificationConfig.missions;
  const missionsRef = userMissionsCollection(uid);

  // Lê o estado atual em uma única query (evita N gets sequenciais).
  const existing = await missionsRef.get();
  const existingIds = new Set(existing.docs.map((d) => d.id));

  const created: string[] = [];
  const skipped: string[] = [];
  const batch = getFirestore().batch();

  for (const def of catalog) {
    if (existingIds.has(def.id)) {
      skipped.push(def.id);
      continue;
    }
    batch.set(missionsRef.doc(def.id), seededMissionDoc(def));
    created.push(def.id);
  }

  if (created.length > 0) {
    await batch.commit();
  }

  return { created, skipped };
}

/** Monta o doc inicial (zerado, não resgatado) de uma missão a partir da Def. */
function seededMissionDoc(def: MissionDef): MissionDoc {
  return {
    id: def.id,
    current: 0,
    target: def.target,
    isClaimed: false,
    updatedAt: FieldValue.serverTimestamp(),
  };
}
