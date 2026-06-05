// Parity tests for `resolveActivity`: each activity type fans out to the EXACT
// current missions + achievements, with by=1 and the catalog-resolved
// target/threshold. Unknown / unwired types throw.

import { resolveActivity } from '../src/lib/activity-mapper';
import { gamificationConfig } from '../src/config/gamification.config';

describe('resolveActivity — activity → effects parity', () => {
  it('predict → daily-predict only (target 3)', () => {
    const { missions, achievements } = resolveActivity('predict', gamificationConfig);
    expect(missions).toEqual([{ id: 'daily-predict', by: 1, target: 3 }]);
    expect(achievements).toEqual([]);
  });

  it('openPack → daily-pack + pack-collector + hundred-stickers', () => {
    const { missions, achievements } = resolveActivity('openPack', gamificationConfig);
    expect(missions).toEqual([{ id: 'daily-pack', by: 1, target: 1 }]);
    expect(achievements).toEqual([
      {
        id: 'pack-collector',
        by: 1,
        threshold: 50,
        reward: { rewardXp: 50, rewardCoins: undefined, rewardGems: undefined },
      },
      {
        id: 'hundred-stickers',
        by: 1,
        threshold: 100,
        reward: { rewardXp: 100, rewardCoins: undefined, rewardGems: undefined },
      },
    ]);
  });

  it('trade → daily-trade + first-trade (1-shot) + hundred-stickers', () => {
    const { missions, achievements } = resolveActivity('trade', gamificationConfig);
    expect(missions).toEqual([{ id: 'daily-trade', by: 1, target: 1 }]);
    expect(achievements).toEqual([
      {
        id: 'first-trade',
        by: 1,
        threshold: null,
        reward: { rewardXp: 25, rewardCoins: undefined, rewardGems: undefined },
      },
      {
        id: 'hundred-stickers',
        by: 1,
        threshold: 100,
        reward: { rewardXp: 100, rewardCoins: undefined, rewardGems: undefined },
      },
    ]);
  });

  it('friendAdded → social-butterfly (threshold 10), no missions', () => {
    const { missions, achievements } = resolveActivity('friendAdded', gamificationConfig);
    expect(missions).toEqual([]);
    expect(achievements).toEqual([
      {
        id: 'social-butterfly',
        by: 1,
        threshold: 10,
        reward: { rewardXp: 75, rewardCoins: undefined, rewardGems: undefined },
      },
    ]);
  });

  it('threads each achievement rewardXp from the catalog into the resolved effect', () => {
    // Reward must come from config (not invented): ground truth per config.
    const { achievements } = resolveActivity('openPack', gamificationConfig);
    const packCollector = achievements.find((a) => a.id === 'pack-collector');
    expect(packCollector?.reward.rewardXp).toBe(50);
    const hundred = achievements.find((a) => a.id === 'hundred-stickers');
    expect(hundred?.reward.rewardXp).toBe(100);
  });

  it('always uses by = 1 for every resolved effect', () => {
    for (const type of ['predict', 'openPack', 'trade', 'friendAdded']) {
      const { missions, achievements } = resolveActivity(type, gamificationConfig);
      for (const m of missions) expect(m.by).toBe(1);
      for (const a of achievements) expect(a.by).toBe(1);
    }
  });
});

describe('resolveActivity — error paths', () => {
  it('throws on an unknown activity type (not wired in activityMap)', () => {
    expect(() => resolveActivity('nonexistent', gamificationConfig)).toThrow(
      /unknown activity type/i,
    );
  });

  it('throws on a wired-but-uncatalogued type (e.g. quiz has no activityMap entry)', () => {
    // daily-quiz exists in the mission catalog, but `quiz` is not wired in the
    // activityMap — so it resolves as an unknown activity type.
    expect(() => resolveActivity('quiz', gamificationConfig)).toThrow(
      /unknown activity type/i,
    );
  });

  it('throws when the activityMap references a missing mission id', () => {
    const broken = {
      ...gamificationConfig,
      activityMap: { predict: { missions: ['ghost-mission'] } },
    };
    expect(() => resolveActivity('predict', broken)).toThrow(
      /references unknown mission id/i,
    );
  });

  it('throws when the activityMap references a missing achievement id', () => {
    const broken = {
      ...gamificationConfig,
      activityMap: { trade: { achievements: ['ghost-achievement'] } },
    };
    expect(() => resolveActivity('trade', broken)).toThrow(
      /references unknown achievement id/i,
    );
  });
});
