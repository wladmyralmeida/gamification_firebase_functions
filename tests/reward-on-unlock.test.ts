// Tests for the pure credit-decision helper `rewardsForUnlocks` (and its
// companions). This is the load-bearing logic for the new feature:
// achievements credit their rewardXp on the locked → unlocked transition,
// EXACTLY ONCE, mirroring the achievement-engine's `unlocked` idempotency anchor.
//
// The controller (report-activity) runs the Firestore transaction; this helper
// decides WHO gets credited and HOW MUCH — so we unit-test it exhaustively here
// instead of needing the emulator.

import {
  rewardsForUnlocks,
  achievementReason,
  DEFAULT_XP_MULTIPLIER,
  incrementCounter,
} from '../src/lib';
import type { ResolvedAchievementEffect } from '../src/lib';
import type { AchievementDoc } from '../src/types';

function doc(overrides: Partial<AchievementDoc> = {}): AchievementDoc {
  return { id: 'x', counter: 0, unlocked: false, ...overrides };
}

function effect(
  overrides: Partial<ResolvedAchievementEffect> = {},
): ResolvedAchievementEffect {
  return {
    id: 'x',
    by: 1,
    threshold: null,
    reward: { rewardXp: 25 },
    ...overrides,
  };
}

describe('achievementReason', () => {
  it('formats the audit reason as achievement:<id>', () => {
    expect(achievementReason('first-trade')).toBe('achievement:first-trade');
    expect(achievementReason('pack-collector')).toBe('achievement:pack-collector');
  });
});

describe('rewardsForUnlocks — credit only on the unlock transition', () => {
  it('credits a 1-shot achievement exactly on its first unlock', () => {
    const before = [doc({ id: 'first-trade', unlocked: false })];
    const after = [doc({ id: 'first-trade', unlocked: true })];
    const effects = [effect({ id: 'first-trade', threshold: null, reward: { rewardXp: 25 } })];

    const credits = rewardsForUnlocks(before, after, effects);

    expect(credits).toEqual([
      { achievementId: 'first-trade', reward: { rewardXp: 25 }, reason: 'achievement:first-trade' },
    ]);
  });

  it('does NOT credit when the achievement was already unlocked (no transition)', () => {
    // before unlocked === after unlocked === true → engine no-oped → no credit.
    const before = [doc({ id: 'first-trade', unlocked: true })];
    const after = [doc({ id: 'first-trade', unlocked: true })];
    const effects = [effect({ id: 'first-trade', threshold: null })];

    expect(rewardsForUnlocks(before, after, effects)).toEqual([]);
  });

  it('does NOT credit a counter achievement on an intermediate increment', () => {
    // counter 4 → 5, threshold 10: still locked, no credit.
    const before = [doc({ id: 'social-butterfly', counter: 4, unlocked: false })];
    const after = [doc({ id: 'social-butterfly', counter: 5, unlocked: false })];
    const effects = [effect({ id: 'social-butterfly', threshold: 10, reward: { rewardXp: 75 } })];

    expect(rewardsForUnlocks(before, after, effects)).toEqual([]);
  });

  it('credits a counter achievement exactly when it crosses the threshold', () => {
    const before = [doc({ id: 'social-butterfly', counter: 9, unlocked: false })];
    const after = [doc({ id: 'social-butterfly', counter: 10, unlocked: true })];
    const effects = [effect({ id: 'social-butterfly', threshold: 10, reward: { rewardXp: 75 } })];

    expect(rewardsForUnlocks(before, after, effects)).toEqual([
      { achievementId: 'social-butterfly', reward: { rewardXp: 75 }, reason: 'achievement:social-butterfly' },
    ]);
  });

  it('credits only the achievements that transitioned in a multi-target activity', () => {
    // openPack fan-out: pack-collector unlocks now; hundred-stickers stays locked.
    const before = [
      doc({ id: 'pack-collector', counter: 49, unlocked: false }),
      doc({ id: 'hundred-stickers', counter: 49, unlocked: false }),
    ];
    const after = [
      doc({ id: 'pack-collector', counter: 50, unlocked: true }),
      doc({ id: 'hundred-stickers', counter: 50, unlocked: false }),
    ];
    const effects = [
      effect({ id: 'pack-collector', threshold: 50, reward: { rewardXp: 50 } }),
      effect({ id: 'hundred-stickers', threshold: 100, reward: { rewardXp: 100 } }),
    ];

    expect(rewardsForUnlocks(before, after, effects)).toEqual([
      { achievementId: 'pack-collector', reward: { rewardXp: 50 }, reason: 'achievement:pack-collector' },
    ]);
  });

  it('returns no credits when nothing transitions', () => {
    const before = [doc({ counter: 1, unlocked: false })];
    const after = [doc({ counter: 2, unlocked: false })];
    expect(rewardsForUnlocks(before, after, [effect({ threshold: 10 })])).toEqual([]);
  });

  it('throws when the three lists are not aligned by index (wiring bug)', () => {
    expect(() => rewardsForUnlocks([doc()], [], [effect()])).toThrow(/aligned by index/i);
    expect(() => rewardsForUnlocks([doc()], [doc()], [])).toThrow(/aligned by index/i);
  });
});

describe('rewardsForUnlocks — XP multiplier semantics', () => {
  it('default multiplier is 1 (no boost): credits exactly the catalog rewardXp', () => {
    expect(DEFAULT_XP_MULTIPLIER).toBe(1);
    const before = [doc({ unlocked: false })];
    const after = [doc({ unlocked: true })];
    const effects = [effect({ threshold: null, reward: { rewardXp: 25 } })];
    expect(rewardsForUnlocks(before, after, effects)[0].reward).toEqual({ rewardXp: 25 });
  });
});

// ── Integration of the pure pieces: engine transition feeds the credit decision.
// Proves the END-TO-END idempotency the controller relies on, using only pure
// functions (no Firestore): drive incrementCounter exactly as the controller
// does, then ask rewardsForUnlocks what to credit.
describe('engine + credit decision — idempotency end-to-end (pure)', () => {
  const COUNTER_EFFECT = effect({ id: 'social-butterfly', threshold: 10, reward: { rewardXp: 75 } });

  function step(before: AchievementDoc): { before: AchievementDoc; after: AchievementDoc } {
    const after = incrementCounter(before, 1, COUNTER_EFFECT.threshold, 'SERVER_TS');
    return { before, after };
  }

  it('credits exactly once across many reportActivity-like calls', () => {
    let current = doc({ id: 'social-butterfly', counter: 0, unlocked: false });
    let totalCredits = 0;
    let totalXp = 0;

    // 15 occurrences; unlock happens on the 10th. Subsequent calls must credit 0.
    for (let i = 0; i < 15; i++) {
      const { before, after } = step(current);
      const credits = rewardsForUnlocks([before], [after], [COUNTER_EFFECT]);
      totalCredits += credits.length;
      totalXp += credits.reduce((sum, c) => sum + (c.reward.rewardXp ?? 0), 0);
      current = after;
    }

    expect(totalCredits).toBe(1); // exactly one unlock → one credit
    expect(totalXp).toBe(75); // exactly the catalog rewardXp, once
    expect(current.unlocked).toBe(true);
  });

  it('a 1-shot achievement credits once then never again', () => {
    const oneShot = effect({ id: 'first-trade', threshold: null, reward: { rewardXp: 25 } });
    let current = doc({ id: 'first-trade', counter: 0, unlocked: false });
    let totalXp = 0;

    for (let i = 0; i < 5; i++) {
      const before = current;
      const after = incrementCounter(before, 1, null, 'SERVER_TS');
      const credits = rewardsForUnlocks([before], [after], [oneShot]);
      totalXp += credits.reduce((sum, c) => sum + (c.reward.rewardXp ?? 0), 0);
      current = after;
    }

    expect(totalXp).toBe(25); // credited exactly once on the first occurrence
  });
});
