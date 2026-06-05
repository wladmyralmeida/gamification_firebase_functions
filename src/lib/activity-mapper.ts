// ════════════════════════════════════════════════════════════════════════
// Mapeador de atividades (puro, sem firebase-admin).
//
// Traduz um `ActivityType` (o que o app dispara) nos efeitos concretos —
// quais missões avançar e quais conquistas incrementar — cruzando o
// `activityMap` com os catálogos de missões/conquistas da config.
//
// Espelha como a produção fan-outa uma única atividade para múltiplos alvos
// (ex: `openPack` avança a missão diária E duas conquistas por contagem).
//
// Garantias:
//   - `by` é sempre 1 (uma ocorrência = +1), como na prod (FieldValue
//     .increment(1) / incrementMissionProgressInTx(...,1)).
//   - Cada conquista carrega seu `threshold` resolvido do catálogo, para o
//     caller passar direto ao achievement-engine sem re-buscar.
//   - Cada conquista também carrega seu `reward` resolvido do catálogo, para o
//     caller creditar na carteira no momento do desbloqueio (sem re-buscar a
//     `AchievementDef`). Missões NÃO carregam reward aqui — o resgate delas é
//     explícito via `claimReward`, não no avanço.
//   - Throw em tipo desconhecido (não registrado no activityMap): o caller
//     trata como erro de wiring, não no-op silencioso.
//   - Throw quando o activityMap referencia um id ausente do catálogo. Isto
//     normalmente é pego no boot por `validateConfig`; aqui é uma rede de
//     segurança defensiva para hosts que pulem a validação.
// ════════════════════════════════════════════════════════════════════════

import type {
  ActivityType,
  GamificationConfig,
  AchievementDef,
  MissionDef,
  RewardSpec,
} from '../types';

/** Quanto cada ocorrência de atividade conta (paridade com a prod: +1). */
const PROGRESS_PER_ACTIVITY = 1;

/** Efeito resolvido sobre uma missão. */
export interface ResolvedMissionEffect {
  id: string;
  /** Unidades de progresso a aplicar (sempre 1). */
  by: number;
  /** Target corrente da missão (do catálogo) — para o caller validar/clampar. */
  target: number;
}

/** Efeito resolvido sobre uma conquista. */
export interface ResolvedAchievementEffect {
  id: string;
  /** Unidades a incrementar (sempre 1). */
  by: number;
  /** `null` = 1-shot; número = baseada em contador. Resolvido do catálogo. */
  threshold: number | null;
  /**
   * Recompensa resolvida do catálogo, creditada na carteira NO DESBLOQUEIO
   * (transição bloqueada → desbloqueada). Conquistas só dão `rewardXp` por
   * convenção, mas o shape carrega coins/gems/extra para hosts que estendam.
   */
  reward: RewardSpec;
}

/** Resultado completo de resolver uma atividade. */
export interface ResolvedActivity {
  missions: ResolvedMissionEffect[];
  achievements: ResolvedAchievementEffect[];
}

/**
 * Resolve um `ActivityType` nos efeitos concretos sobre missões/conquistas.
 *
 * @param type   Tipo de atividade disparado pelo app.
 * @param config Config de gamificação (catálogos + activityMap).
 * @throws Error se o tipo não estiver no activityMap, ou se referenciar um id
 *               ausente dos catálogos.
 */
export function resolveActivity(
  type: ActivityType,
  config: GamificationConfig,
): ResolvedActivity {
  const effect = config.activityMap[type];
  if (!effect) {
    throw new Error(`unknown activity type "${type}" (not wired in activityMap)`);
  }

  const missionById = indexById(config.missions);
  const achievementById = indexById(config.achievements);

  const missions: ResolvedMissionEffect[] = (effect.missions ?? []).map((id) => {
    const def = missionById.get(id);
    if (!def) {
      throw new Error(
        `activity "${type}" references unknown mission id "${id}"`,
      );
    }
    return { id, by: PROGRESS_PER_ACTIVITY, target: def.target };
  });

  const achievements: ResolvedAchievementEffect[] = (
    effect.achievements ?? []
  ).map((id) => {
    const def = achievementById.get(id);
    if (!def) {
      throw new Error(
        `activity "${type}" references unknown achievement id "${id}"`,
      );
    }
    return {
      id,
      by: PROGRESS_PER_ACTIVITY,
      threshold: def.threshold,
      reward: {
        rewardXp: def.rewardXp,
        rewardCoins: def.rewardCoins,
        rewardGems: def.rewardGems,
      },
    };
  });

  return { missions, achievements };
}

/** Indexa uma lista de defs (que têm `id`) por id, para lookup O(1). */
function indexById<T extends MissionDef | AchievementDef>(
  defs: T[],
): Map<string, T> {
  const map = new Map<string, T>();
  for (const def of defs) {
    map.set(def.id, def);
  }
  return map;
}
