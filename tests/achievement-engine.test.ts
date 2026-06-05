// Tests for the pure achievement engine: incrementCounter, isUnlocked.
//
// Two modes:
//   - threshold number → counter-based: counter += by; unlock at counter >= threshold.
//   - threshold null   → one-shot: unlock on the first occurrence, no counting.
// The `unlocked` flag is the idempotency anchor.

import { incrementCounter, isUnlocked } from '../src/lib/achievement-engine';
import type { AchievementDoc } from '../src/types';

function makeDoc(overrides: Partial<AchievementDoc> = {}): AchievementDoc {
  return {
    id: 'social-butterfly',
    counter: 0,
    unlocked: false,
    ...overrides,
  };
}

describe('incrementCounter — counter-based (threshold number)', () => {
  it('increments the counter without unlocking before the threshold', () => {
    // social-butterfly ground truth: threshold 10.
    const doc = makeDoc({ counter: 0 });
    const next = incrementCounter(doc, 1, 10);
    expect(next.counter).toBe(1);
    expect(next.unlocked).toBe(false);
  });

  it('accumulates across calls', () => {
    let doc = makeDoc({ counter: 0 });
    for (let i = 0; i < 5; i++) {
      doc = incrementCounter(doc, 1, 10);
    }
    expect(doc.counter).toBe(5);
    expect(doc.unlocked).toBe(false);
  });

  it('unlocks exactly when the counter reaches the threshold', () => {
    const doc = makeDoc({ counter: 9 });
    const next = incrementCounter(doc, 1, 10);
    expect(next.counter).toBe(10);
    expect(next.unlocked).toBe(true);
  });

  it('unlocks when the counter passes the threshold in one step', () => {
    const doc = makeDoc({ counter: 0 });
    const next = incrementCounter(doc, 50, 10);
    expect(next.counter).toBe(50);
    expect(next.unlocked).toBe(true);
  });

  it('stamps unlockedAt only on the unlock transition', () => {
    // No unlock → no anchor.
    const below = incrementCounter(makeDoc({ counter: 0 }), 1, 10, 'SERVER_TS');
    expect('unlockedAt' in below).toBe(false);
    // Unlock → anchor applied.
    const unlocked = incrementCounter(makeDoc({ counter: 9 }), 1, 10, 'SERVER_TS');
    expect(unlocked.unlockedAt).toBe('SERVER_TS');
  });

  it('is idempotent once unlocked: further increments are no-ops (same ref)', () => {
    const doc = makeDoc({ counter: 10, unlocked: true });
    expect(incrementCounter(doc, 5, 10)).toBe(doc);
  });

  it('treats by <= 0 as no count', () => {
    const doc = makeDoc({ counter: 3 });
    expect(incrementCounter(doc, 0, 10).counter).toBe(3);
    expect(incrementCounter(doc, -2, 10).counter).toBe(3);
  });

  it('does not mutate the original doc', () => {
    const doc = makeDoc({ counter: 9 });
    incrementCounter(doc, 1, 10, 'SERVER_TS');
    expect(doc.counter).toBe(9);
    expect(doc.unlocked).toBe(false);
  });
});

describe('incrementCounter — one-shot (threshold null)', () => {
  it('unlocks on the first occurrence without touching the counter', () => {
    // first-trade ground truth: threshold null.
    const doc = makeDoc({ id: 'first-trade', counter: 0 });
    const next = incrementCounter(doc, 1, null);
    expect(next.unlocked).toBe(true);
    expect(next.counter).toBe(0); // counter is never incremented for 1-shot
  });

  it('stamps unlockedAt on the first unlock', () => {
    const doc = makeDoc({ id: 'first-trade' });
    const next = incrementCounter(doc, 1, null, 'SERVER_TS');
    expect(next.unlockedAt).toBe('SERVER_TS');
  });

  it('is idempotent once unlocked (same ref)', () => {
    const doc = makeDoc({ id: 'first-trade', unlocked: true });
    expect(incrementCounter(doc, 1, null)).toBe(doc);
  });
});

describe('isUnlocked', () => {
  it('reflects the unlocked flag', () => {
    expect(isUnlocked(makeDoc({ unlocked: false }))).toBe(false);
    expect(isUnlocked(makeDoc({ unlocked: true }))).toBe(true);
  });
});
