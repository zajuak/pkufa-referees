import type { ChannelStats, Level } from './types.ts';
import { matchSemester, semesterLabel, type Semester } from './weeks.ts';

export interface LevelPeriod { season: string; semester: Semester }
export const levelPeriodKey = ({ season, semester }: LevelPeriod) => `${season}:${semester}`;
export const levelPeriodLabel = ({ season, semester }: LevelPeriod) => `${season} · ${semesterLabel(semester)}`;
export function validLevelPeriodKey(key: string) {
  const [season, semester, extra] = key.split(':');
  return validLevelSeason(season) && ['autumn', 'spring'].includes(semester) && extra === undefined;
}
export function currentLevelPeriod(season: string, now = new Date()): LevelPeriod {
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const year = Number(date.slice(0, 4)), month = Number(date.slice(5, 7));
  const academicYear = month >= 7 ? year : year - 1;
  const targetYear = Number(season.slice(0, 4));
  return { season, semester: academicYear < targetYear ? 'autumn' : academicYear > targetYear ? 'spring' : matchSemester({ date }) };
}
export function nextLevelPeriod(period: LevelPeriod): LevelPeriod {
  return period.semester === 'autumn' ? { season: period.season, semester: 'spring' } : { season: nextLevelSeason(period.season), semester: 'autumn' };
}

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

/** Compatibility for callers that only specify an academic season. */
export function levelForSeason(stats: ChannelStats, season: string): Level {
  return levelForSemester(stats, { season, semester: 'autumn' });
}

/** Semester approvals override older annual approvals and carry forward. */
export function levelForSemester(stats: ChannelStats, period: LevelPeriod): Level {
  const annual: Record<string, Level> = {
    ...(stats.levelOverride ? { [legacyOverrideSeason]: stats.levelOverride } : {}),
    ...stats.levelOverrides,
  };
  const approved: Record<string, Level> = Object.fromEntries(Object.entries(annual).map(([season, level]) => [`${season}:autumn`, level]));
  Object.assign(approved, stats.semesterLevelOverrides);
  const effective = Object.keys(approved).filter(key => validLevelPeriodKey(key) && key <= levelPeriodKey(period)).sort().at(-1);
  return effective ? approved[effective] : stats.baseLevel;
}
