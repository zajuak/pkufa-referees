import type { ChannelStats, Level } from './types.ts';

// The original undated manual overrides were introduced in this season.
const legacyOverrideSeason = '2026–27';

export function validLevelSeason(season: unknown): season is string {
  return typeof season === 'string' && /^\d{4}–\d{2}$/.test(season)
    && Number(season.slice(5)) === (Number(season.slice(0, 4)) + 1) % 100;
}

export function nextLevelSeason(season: string): string {
  const year = Number(season.slice(0, 4)) + 1;
  return `${year}–${String((year + 1) % 100).padStart(2, '0')}`;
}

/** A season's approved level applies to its whole season and carries forward. */
export function levelForSeason(stats: ChannelStats, season: string): Level {
  const approved: Record<string, Level> = {
    ...(stats.levelOverride ? { [legacyOverrideSeason]: stats.levelOverride } : {}),
    ...stats.levelOverrides,
  };
  const effective = Object.keys(approved).filter(key => validLevelSeason(key) && key <= season).sort().at(-1);
  return effective ? approved[effective] : stats.baseLevel;
}
