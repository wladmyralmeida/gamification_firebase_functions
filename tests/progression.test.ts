// Parity tests for `levelFromXp` against the ground-truth level curve.
//
// The level is the HIGHEST step whose `minXp <= xp`. We assert behaviour at
// every boundary: exactly at `minXp` (the step is reached) and at `minXp - 1`
// (the previous step still holds). This pins down the curve edges 1:1.

import { levelFromXp } from '../src/lib/progression';
import type { LevelThreshold } from '../src/types';

// Ground-truth curve (mirrors gamification.config.ts levelCurve).
const levelCurve: LevelThreshold[] = [
  { level: 1, minXp: 0, title: 'Novato' },
  { level: 2, minXp: 500, title: 'Torcedor' },
  { level: 3, minXp: 1200, title: 'Fã' },
  { level: 4, minXp: 2500, title: 'Craque' },
  { level: 5, minXp: 5000, title: 'Ídolo' },
  { level: 6, minXp: 10000, title: 'Lenda' },
  { level: 7, minXp: 20000, title: 'Expert' },
  { level: 8, minXp: 35000, title: 'Mestre' },
  { level: 9, minXp: 50000, title: 'Campeão' },
  { level: 10, minXp: 75000, title: 'Superestrela' },
];

describe('levelFromXp — boundaries match the level curve', () => {
  it.each(levelCurve)(
    'XP === minXp ($minXp) lands exactly on level $level ($title)',
    ({ level, minXp, title }) => {
      // Arrange / Act
      const info = levelFromXp(minXp, levelCurve);

      // Assert: at the boundary the step is reached.
      expect(info.level).toBe(level);
      expect(info.minXp).toBe(minXp);
      expect(info.title).toBe(title);
    },
  );

  it.each(levelCurve.slice(1))(
    'XP === minXp - 1 ($minXp - 1) stays on the previous level (before $level)',
    ({ level, minXp }) => {
      // Arrange
      const prev = levelCurve[level - 2]; // level N is index N-1; previous is N-2.

      // Act
      const info = levelFromXp(minXp - 1, levelCurve);

      // Assert: one below the threshold still belongs to the previous step.
      expect(info.level).toBe(prev.level);
      expect(info.minXp).toBe(prev.minXp);
      expect(info.title).toBe(prev.title);
    },
  );
});

describe('levelFromXp — clamps invalid XP to level 1', () => {
  it.each([
    ['negative', -1],
    ['NaN', NaN],
    ['-Infinity', -Infinity],
    ['zero', 0],
  ])('treats %s XP as the first step (Novato)', (_label, xp) => {
    const info = levelFromXp(xp as number, levelCurve);
    expect(info.level).toBe(1);
    expect(info.minXp).toBe(0);
    expect(info.title).toBe('Novato');
  });
});

describe('levelFromXp — progress / xpToNext semantics', () => {
  it('reports full progress and zero xpToNext at the max step', () => {
    const info = levelFromXp(80000, levelCurve);
    expect(info.level).toBe(10);
    expect(info.progress).toBe(1);
    expect(info.xpToNext).toBe(0);
  });

  it('reports fractional progress toward the next step', () => {
    // Halfway between level 1 (0) and level 2 (500) → 250 XP.
    const info = levelFromXp(250, levelCurve);
    expect(info.level).toBe(1);
    expect(info.progress).toBeCloseTo(0.5, 10);
    expect(info.xpToNext).toBe(250);
  });

  it('reports zero progress at the start of a step', () => {
    const info = levelFromXp(500, levelCurve);
    expect(info.level).toBe(2);
    expect(info.progress).toBe(0);
    expect(info.xpToNext).toBe(700); // 1200 - 500
  });
});
