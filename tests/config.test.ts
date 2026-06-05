// Tests for `validateConfig` (Zod-backed boot validation):
//   - accepts the default ground-truth config,
//   - rejects an activityMap that references a missing mission id,
//   - rejects a config whose spendable currency is not in `known`.

import { validateConfig } from '../src/config/gamification.config.schema';
import { gamificationConfig } from '../src/config/gamification.config';

// Deep clone so mutations in one test never leak into another.
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

describe('validateConfig — happy path', () => {
  it('accepts the default config and returns it', () => {
    const result = validateConfig(gamificationConfig);
    expect(result).toEqual(gamificationConfig);
  });

  it('does not throw on the ground-truth catalogs', () => {
    expect(() => validateConfig(gamificationConfig)).not.toThrow();
  });
});

describe('validateConfig — rejects broken activityMap references', () => {
  it('throws when activityMap references a missing mission id', () => {
    const broken = clone(gamificationConfig);
    broken.activityMap.predict = { missions: ['does-not-exist'] };
    expect(() => validateConfig(broken)).toThrow(/unknown mission id/i);
  });

  it('throws when activityMap references a missing achievement id', () => {
    const broken = clone(gamificationConfig);
    broken.activityMap.openPack = { achievements: ['phantom-achievement'] };
    expect(() => validateConfig(broken)).toThrow(/unknown achievement id/i);
  });
});

describe('validateConfig — rejects bad currency catalog', () => {
  it('throws when spendable contains a currency not in known', () => {
    const broken = clone(gamificationConfig);
    broken.currencies.spendable = ['coins', 'doubloons']; // doubloons ∉ known
    // ZodError.message is a JSON-stringified issues array (quotes escaped),
    // so match the stable substring rather than the surrounding quote chars.
    expect(() => validateConfig(broken)).toThrow(
      /spendable currency .*doubloons.* is not in currencies\.known/i,
    );
  });
});
