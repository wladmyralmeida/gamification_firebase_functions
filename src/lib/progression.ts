// ════════════════════════════════════════════════════════════════════════
// Progressão de nível (pura, determinística).
//
// Porta de `functions/levels.js#levelFromXp` (World Cup) com o mesmo
// algoritmo: o nível é o MAIOR degrau cujo `minXp <= xp`; default 1 quando
// o XP é menor que o primeiro degrau (ou negativo / NaN).
//
// SEM dependências do firebase-admin. Recebe a curva por parâmetro (a config
// é dona dos valores), nunca importa a config diretamente — mantém a função
// testável de forma isolada e reutilizável por hosts com curvas próprias.
// ════════════════════════════════════════════════════════════════════════

import type { LevelThreshold } from '../types';

/**
 * Resultado derivado de um total de XP contra uma curva de níveis.
 *
 * - `level`/`minXp`/`title`: o degrau atual.
 * - `progress`: fração [0..1] do caminho até o próximo degrau. `1` quando já
 *   está no degrau máximo (não há "próximo").
 * - `xpToNext`: XP faltando para o próximo degrau. `0` no degrau máximo.
 */
export interface LevelInfo {
  level: number;
  minXp: number;
  title: string;
  progress: number;
  xpToNext: number;
}

/**
 * Deriva o nível a partir de um total de XP e da curva de níveis.
 *
 * Determinístico: a mesma entrada produz sempre a mesma saída. Não muta a
 * curva. Robusto a XP inválido (negativo, NaN, não-número) — clampa para 0,
 * espelhando o `Number(xp) || 0` da produção.
 *
 * @param xp    Total de XP acumulado do usuário.
 * @param curve Curva de níveis (assumida ordenada por minXp ascendente, como
 *              imposto por `validateConfig`). Não reordena — confia no
 *              contrato validado no boot.
 */
export function levelFromXp(xp: number, curve: LevelThreshold[]): LevelInfo {
  const safeXp = Number.isFinite(xp) && xp > 0 ? xp : 0;

  // Degrau atual = maior cujo minXp <= safeXp. Default ao primeiro degrau.
  // (O primeiro é o fallback de nível 1 — a curva validada começa em minXp 0.)
  let currentIndex = 0;
  for (let i = 0; i < curve.length; i++) {
    if (safeXp >= curve[i].minXp) {
      currentIndex = i;
    } else {
      break;
    }
  }

  const current = curve[currentIndex];
  const next = curve[currentIndex + 1];

  // No degrau máximo não há "próximo": progresso pleno, nada faltando.
  if (!next) {
    return {
      level: current.level,
      minXp: current.minXp,
      title: current.title,
      progress: 1,
      xpToNext: 0,
    };
  }

  const span = next.minXp - current.minXp;
  const into = safeXp - current.minXp;
  // span é > 0 pela invariante de monotonicidade estrita da curva validada;
  // guarda defensiva mesmo assim para não dividir por zero.
  const progress = span > 0 ? clamp01(into / span) : 0;
  const xpToNext = Math.max(0, next.minXp - safeXp);

  return {
    level: current.level,
    minXp: current.minXp,
    title: current.title,
    progress,
    xpToNext,
  };
}

/** Clampa um número ao intervalo [0, 1]. */
function clamp01(value: number): number {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}
