// Tests for the pure mission engine: applyProgress, isClaimable, claim,
// resetDaily. All helpers return NEW docs and never mutate the input.

import {
  applyProgress,
  isClaimable,
  claim,
  resetDaily,
} from '../src/lib/mission-engine';
import type { MissionDoc } from '../src/types';

// daily-predict ground truth: target 3.
function makeDoc(overrides: Partial<MissionDoc> = {}): MissionDoc {
  return {
    id: 'daily-predict',
    current: 0,
    target: 3,
    isClaimed: false,
    ...overrides,
  };
}

describe('applyProgress', () => {
  it('increments progress by the given amount', () => {
    const doc = makeDoc({ current: 0 });
    const next = applyProgress(doc, 1, 3);
    expect(next.current).toBe(1);
    expect(next.target).toBe(3);
    expect(next.isClaimed).toBe(false);
  });

  it('clamps current to target (never overshoots)', () => {
    const doc = makeDoc({ current: 2 });
    const next = applyProgress(doc, 5, 3);
    expect(next.current).toBe(3); // clamped, not 7
  });

  it('marks the mission completed (reaches target) without overshooting', () => {
    const doc = makeDoc({ current: 2 });
    const next = applyProgress(doc, 1, 3);
    expect(next.current).toBe(3);
    expect(isClaimable(next)).toBe(true); // completed and not claimed
  });

  it('is a no-op for progress when by <= 0 (but normalizes the doc)', () => {
    const doc = makeDoc({ current: 1 });
    expect(applyProgress(doc, 0, 3).current).toBe(1);
    expect(applyProgress(doc, -4, 3).current).toBe(1);
  });

  it('refreshes target to the current MissionDef value', () => {
    const doc = makeDoc({ current: 0, target: 1 });
    const next = applyProgress(doc, 1, 3); // catalog target changed to 3
    expect(next.target).toBe(3);
  });

  it('stamps updatedAt only when an anchor is provided', () => {
    const doc = makeDoc();
    expect('updatedAt' in applyProgress(doc, 1, 3)).toBe(false);
    const stamped = applyProgress(doc, 1, 3, 'SERVER_TS');
    expect(stamped.updatedAt).toBe('SERVER_TS');
  });

  it('does not mutate the original doc (immutability)', () => {
    const doc = makeDoc({ current: 1 });
    applyProgress(doc, 2, 3, 'SERVER_TS');
    expect(doc.current).toBe(1);
    expect('updatedAt' in doc).toBe(false);
  });
});

describe('isClaimable', () => {
  it('is true when current >= target and not yet claimed', () => {
    expect(isClaimable(makeDoc({ current: 3, target: 3 }))).toBe(true);
  });

  it('is false when below target', () => {
    expect(isClaimable(makeDoc({ current: 2, target: 3 }))).toBe(false);
  });

  it('is false once already claimed', () => {
    expect(isClaimable(makeDoc({ current: 3, target: 3, isClaimed: true }))).toBe(
      false,
    );
  });
});

describe('claim', () => {
  it('transitions isClaimed from false to true', () => {
    const doc = makeDoc({ current: 3, target: 3, isClaimed: false });
    const next = claim(doc);
    expect(next.isClaimed).toBe(true);
    expect(doc.isClaimed).toBe(false); // original untouched
  });

  it('is idempotent: an already-claimed doc returns unchanged (same ref)', () => {
    const doc = makeDoc({ current: 3, target: 3, isClaimed: true });
    expect(claim(doc)).toBe(doc);
  });

  it('stamps updatedAt only when an anchor is provided', () => {
    const doc = makeDoc({ current: 3, target: 3 });
    expect('updatedAt' in claim(doc)).toBe(false);
    expect(claim(doc, 'SERVER_TS').updatedAt).toBe('SERVER_TS');
  });
});

describe('resetDaily', () => {
  it('zeroes progress and clears the claimed flag', () => {
    const doc = makeDoc({ current: 3, target: 3, isClaimed: true });
    const next = resetDaily(doc, 'NOW', 3, 'NEXT_RESET');
    expect(next.current).toBe(0);
    expect(next.isClaimed).toBe(false);
  });

  it('recomputes target and sets the reset/updated anchors', () => {
    const doc = makeDoc({ current: 3, target: 1, isClaimed: true });
    const next = resetDaily(doc, 'NOW', 3, 'NEXT_RESET');
    expect(next.target).toBe(3);
    expect(next.updatedAt).toBe('NOW');
    expect(next.resetsAt).toBe('NEXT_RESET');
  });

  it('does not mutate the original doc (immutability)', () => {
    const doc = makeDoc({ current: 3, target: 3, isClaimed: true });
    resetDaily(doc, 'NOW', 3, 'NEXT_RESET');
    expect(doc.current).toBe(3);
    expect(doc.isClaimed).toBe(true);
  });
});
