import { describe, expect, it } from 'vitest';
import { availableSeasons, calculateOfficial, displayLevel, effectiveMatchStatus, getChannelSummary, getCompetitionSummaries, getSeasonPoints, getSeasonWage, getUpgradeRecommendation, HISTORY_SEASON, participationCounts } from '../src/domain/calculations';
import type { Match, Referee } from '../src/domain/types';
import { matchStageLabel, stageFor } from '../src/domain/stages';
import { currentLevelPeriod, levelForSeason, levelForSemester, nextLevelPeriod } from '../src/domain/levels';

function match(overrides: Partial<Match> = {}): Match {
  return {
    id: 'm1', season: '2026–27', week: 1, channel: 'eleven', competition: '新生杯', date: '2026-11-01', time: '12:00-14:00', venue: '北场', group: 'A', home: '甲', away: '乙', stage: 'group', division: null, status: 'completed', note: '', bonuses: [], officials: [], ...overrides,
  };
}

const referee: Referee = {
  id: 'r1', name: '测试裁判', channels: {
    eleven: { basePoints: 0, baseLevel: 'E', previousWage: 100, historical: { pointsEarned: 0, roleCounts: {}, bonusWage: 0, deductedWage: 0, bonusPoints: 0, deductedPoints: 0 } },
    five: { basePoints: 0, baseLevel: 'C', previousWage: 50, historical: { pointsEarned: 0, roleCounts: {}, bonusWage: 0, deductedWage: 0, bonusPoints: 0, deductedPoints: 0 } },
  },
};

describe('工资和积分规则', () => {
  it('升级周期从秋季到同学年春季，再到下一学年秋季，北京时间换学期', () => {
    expect(nextLevelPeriod({ season: '2026–27', semester: 'autumn' })).toEqual({ season: '2026–27', semester: 'spring' });
    expect(nextLevelPeriod({ season: '2026–27', semester: 'spring' })).toEqual({ season: '2027–28', semester: 'autumn' });
    expect(currentLevelPeriod('2026–27', new Date('2027-01-31T15:59:00Z')).semester).toBe('autumn');
    expect(currentLevelPeriod('2026–27', new Date('2027-01-31T16:00:00Z')).semester).toBe('spring');
    expect(currentLevelPeriod('2027–28', new Date('2027-06-30T16:00:00Z')).semester).toBe('autumn');
  });

  it('兼容旧学年等级，同一生效学期以新登记优先，后续持续沿用', () => {
    const stats = { ...referee.channels.eleven!, levelOverride: 'D' as const, levelOverrides: { '2027–28': 'B' as const }, semesterLevelOverrides: { '2026–27:spring': 'C' as const, '2027–28:autumn': 'A' as const } };
    for (const [season, semester, expected] of [['2025–26', 'spring', 'E'], ['2026–27', 'autumn', 'D'], ['2026–27', 'spring', 'C'], ['2027–28', 'autumn', 'A'], ['2028–29', 'spring', 'A']] as const) expect(levelForSemester(stats, { season, semester })).toBe(expected);
  });

  it.each([['eleven', 'referee', 90, 125], ['five', 'first', 40, 60]] as const)('%s 学期升级只改春季收入，不追改秋季和已审核历史工资', (channel, role, autumnWage, springWage) => {
    const r = structuredClone(referee);r.channels[channel]!.semesterLevelOverrides = { '2026–27:spring': 'A' };
    const game = match({ channel, event: channel === 'eleven' ? 'freshmen-cup' : 'womens-pku-cup', competition: channel === 'eleven' ? '新生杯' : '女足北大杯', officials: [{ role, refereeId: r.id, name: r.name }] });
    const spring = { ...game, id: 'spring', date: '2027-03-06' };
    const wages = getSeasonWage(r, channel, '2026–27', [game, spring], [])!;
    expect(wages.contributions.map(c => c.baseWage)).toEqual([autumnWage, springWage]);
    expect(wages.total).toBe(autumnWage + springWage);
    expect(getSeasonWage(r, channel, HISTORY_SEASON, [], [])!.total).toBe(referee.channels[channel]!.previousWage);
    expect(getSeasonPoints(r, channel, '2026–27', [game, spring], [])).toEqual(getSeasonPoints(referee, channel, '2026–27', [game, spring], []));
  });

  it('跨学期换裁各按实际执裁学期等级与分配比例核算', () => {
    const r = structuredClone(referee); r.channels.eleven!.semesterLevelOverrides = { '2026–27:spring': 'A' };
    const game = match({ date: '2027-01-30', officials: [
      { role: 'referee', refereeId: r.id, name: r.name, fraction: 0.5, allocationPercent: 80, actualBonus: 3 },
      { role: 'referee', refereeId: r.id, name: r.name, fraction: 0.5, allocationPercent: 70, actualBonus: 5, dutyDate: '2027-02-06', dutyTime: '12:00-14:00' },
    ] });
    const wages = getSeasonWage(r, 'eleven', '2026–27', [game], [])!;
    expect(wages.contributions.map(c => c.baseWage)).toEqual([72, 87.5]);
    expect(wages.total).toBe(167.5);
  });
  it.each([
    ['eleven', 'referee', 125], ['eleven', 'assistant1', 70], ['eleven', 'fourth', 45],
    ['five', 'first', 60], ['five', 'third', 30],
  ] as const)('本赛季人工等级应用到 %s %s 的整季工资，保留历史和积分', (channel, role, baseWage) => {
    const r = structuredClone(referee); r.channels[channel]!.levelOverride = 'A';
    const game = match({ channel, event: channel === 'eleven' ? 'freshmen-cup' : 'womens-pku-cup', competition: channel === 'eleven' ? '新生杯' : '女足北大杯', officials: [{ role, refereeId: r.id, name: r.name }] });
    const games = [game, { ...game, id: 'old', season: HISTORY_SEASON }];
    const original = getSeasonWage(referee, channel, HISTORY_SEASON, games, [])!;
    expect(getSeasonWage(r, channel, '2026–27', games, [])).toMatchObject({ matchWage: baseWage, total: baseWage });
    expect(getSeasonWage(r, channel, HISTORY_SEASON, games, [])).toEqual(original);
    expect(getChannelSummary(r, channel, games, [])?.points).toBe(getChannelSummary(referee, channel, games, [])?.points);
    expect(r.channels[channel]!.baseLevel).toBe(referee.channels[channel]!.baseLevel);
  });

  it('按生效赛季选择等级，年末升级不改本季，且沿用至后续赛季', () => {
    const stats = { ...referee.channels.eleven!, levelOverride: 'D' as const, levelOverrides: { '2027–28': 'A' as const } };
    expect(levelForSeason(stats, '2025–26')).toBe('E');
    expect(levelForSeason(stats, '2026–27')).toBe('D');
    expect(levelForSeason(stats, '2027–28')).toBe('A');
    expect(levelForSeason(stats, '2028–29')).toBe('A');
    expect(levelForSeason({ ...stats, levelOverrides: { '2026–27': 'B', '2027–28': 'C' } }, '2027–28')).toBe('C');
  });

  it('续赛分配比例和自定义工资也采用对应赛季的人工等级', () => {
    const r = structuredClone(referee); r.channels.eleven!.levelOverrides = { '2026–27': 'A', '2027–28': 'B' };
    const game = match({ officials: [{ role: 'referee', refereeId: r.id, name: r.name, fraction: 0.5, allocationPercent: 80, actualBonus: 7 }] });
    const custom = { 'freshmen-cup': { A: [150, 75, 50], B: [120, 65, 40] } };
    expect(getSeasonWage(r, 'eleven', '2026–27', [game], [], custom)).toMatchObject({ matchWage: 120, bonusWage: 7, total: 127 });
    const future = { ...game, season: '2027–28' };
    expect(getSeasonWage(r, 'eleven', '2027–28', [future], [], custom)).toMatchObject({ matchWage: 96, bonusWage: 7, total: 103 });
  });
  it.each(['referee', 'assistant1', 'assistant2', 'additionalAssistant1', 'additionalAssistant2', 'fourth'] as const)('三四名决赛的 %s 积分、工资、补贴与排位赛相同', role => {
    const official = { role, refereeId: 'r1', name: '测试裁判' };
    for (const level of ['A', 'B', 'C', 'D', 'E'] as const) for (const event of ['freshmen-cup', 'mens-pku-cup'] as const) {
      const game = match({ event, competition: event === 'freshmen-cup' ? '新生杯' : '男足北大杯', division: event === 'mens-pku-cup' ? '甲' : null, stage: 'third', stageDetail: '三四名决赛' });
      expect(calculateOfficial(game, official, level)).toEqual(calculateOfficial({ ...game, stage: 'placement' }, official, level));
      expect(calculateOfficial({ ...game, time: '09:00-11:00', bonuses: ['badWeather'] }, { ...official, substitute: true }, level)).toEqual(calculateOfficial({ ...game, stage: 'placement', time: '09:00-11:00', bonuses: ['badWeather'] }, { ...official, substitute: true }, level));
      const half = { ...official, fraction: 0.5 as const, allocationPercent: 80, actualBonus: 7 };
      expect(calculateOfficial(game, half, level)).toEqual(calculateOfficial({ ...game, stage: 'placement' }, half, level));
    }
  });

  it('三四名决赛保留独立阶段和名称，新生杯积分为4/2/1且无决赛补贴', () => {
    const game = match({ date: '2026-12-06', stage: stageFor('三四名决赛'), stageDetail: '三四名决赛', group: '' });
    expect(game.stage).toBe('third'); expect(matchStageLabel(game)).toBe('三四名决赛');
    for (const [role, points, wage] of [['referee', 4, 110], ['assistant1', 2, 60], ['fourth', 1, 30]] as const) expect(calculateOfficial(game, { role, refereeId: 'r1', name: '测试裁判' }, 'C')).toEqual({ points, baseWage: wage, bonusWage: 0, wage });
  });
  it('叠加十一人制北大杯与甲组倍率', () => {
    const result = calculateOfficial(match({ competition: '男足北大杯', division: '甲' }), { role: 'referee', refereeId: 'r1', name: '测试裁判' }, 'A');
    expect(result.points).toBeCloseTo(4.8);
    expect(result.baseWage).toBeCloseTo(137.5);
  });

  it('计算半决赛积分与早场补贴', () => {
    const result = calculateOfficial(match({ stage: 'semifinal', time: '09:00-11:00', bonuses: ['early'] }), { role: 'assistant1', refereeId: 'r1', name: '测试裁判' }, 'B');
    expect(result.points).toBe(3);
    expect(result.bonusWage).toBe(20);
    expect(result.wage).toBe(85);
  });

  it('临时替补在基础工资外增加 10 元且不改变积分', () => {
    const result = calculateOfficial(match(), { role: 'referee', refereeId: 'r1', name: '测试裁判', substitute: true }, 'A');
    expect(result.points).toBe(4);
    expect(result.baseWage).toBe(125);
    expect(result.bonusWage).toBe(10);
    expect(result.wage).toBe(135);
  });

  it('按五人制岗位和决赛阶段计算', () => {
    const game = match({ channel: 'five', event: 'womens-pku-cup', competition: '女足北大杯', stage: 'final' });
    expect(calculateOfficial(game, { role: 'first', refereeId: 'r1', name: '测试裁判' }, 'C')).toMatchObject({ points: 3, wage: 60 });
    expect(calculateOfficial(game, { role: 'third', refereeId: 'r1', name: '测试裁判' }, 'C')).toMatchObject({ points: 1.5, wage: 30 });
  });

  it('保持渠道独立并按赛季汇总工资', () => {
    const matches = [
      match({ officials: [{ role: 'referee', refereeId: 'r1', name: '测试裁判' }] }),
      match({ id: 'm2', channel: 'five', event: 'womens-pku-cup', competition: '女足北大杯', officials: [{ role: 'first', refereeId: 'r1', name: '测试裁判' }] }),
      match({ id: 'm3', date: '2999-11-01', status: 'scheduled', officials: [{ role: 'referee', refereeId: 'r1', name: '测试裁判' }] }),
    ];
    const adjustments = [{ id: 'a1', refereeId: 'r1', channel: 'eleven' as const, season: '2026–27', date: '2026-11-01', type: 'reward' as const, points: 2, wage: 10, reason: '测试' }];
    expect(getChannelSummary(referee, 'eleven', matches, adjustments)?.points).toBe(6);
    expect(getChannelSummary(referee, 'five', matches, adjustments)?.points).toBe(2);
    expect(getSeasonWage(referee, 'eleven', '2026–27', matches, adjustments)?.total).toBe(100);
    expect(getSeasonWage(referee, 'eleven', HISTORY_SEASON, matches, adjustments)?.total).toBe(100);
    expect(availableSeasons(matches, adjustments)).toContain(HISTORY_SEASON);
  });

  it('按当前赛季和赛事独立核算，不重复历史基础积分', () => {
    const experienced: Referee = { ...referee, channels: { ...referee.channels, eleven: { ...referee.channels.eleven!, basePoints: 100 } } };
    const official = { role: 'referee' as const, refereeId: 'r1', name: '测试裁判' };
    const matches = [
      match({ event: 'freshmen-cup', officials: [official] }),
      match({ id: 'm2', event: 'mens-pku-cup', competition: '男足北大杯', division: '甲', officials: [official] }),
      match({ id: 'm3', event: 'other' as never, competition: '集智计电', officials: [official] }),
      match({ id: 'm4', season: HISTORY_SEASON, event: 'freshmen-cup', officials: [official] }),
      match({ id: 'm5', date: '2999-11-01', status: 'scheduled', event: 'freshmen-cup', officials: [official] }),
    ];
    const adjustments = [
      { id: 'a1', refereeId: 'r1', channel: 'eleven' as const, season: '2026–27', event: 'freshmen-cup' as const, date: '2026-11-01', type: 'reward' as const, points: 2, wage: 10, reason: '赛事奖励' },
      { id: 'a2', refereeId: 'r1', channel: 'eleven' as const, season: '2026–27', date: '2026-11-01', type: 'reward' as const, points: 3, wage: 20, reason: '未归赛事' },
    ];
    const summaries = getCompetitionSummaries(experienced, 'eleven', '2026–27', matches, adjustments);
    expect(summaries.find((item) => item.event === 'freshmen-cup')).toMatchObject({ points: 6, total: 100 });
    const mens = summaries.find((item) => item.event === 'mens-pku-cup');
    expect(mens?.points).toBeCloseTo(4.8);
    expect(mens?.total).toBeCloseTo(99);
    expect(summaries).toHaveLength(3);
    expect(summaries.reduce((sum, item) => sum + item.points, 0)).toBeCloseTo(10.8);
    expect(summaries.find((item) => item.event === 'womens-pku-cup')).toMatchObject({ points: 0, total: 0 });
    const eventWage = summaries.reduce((sum, item) => sum + item.total, 0);
    expect(eventWage + 20).toBeCloseTo(getSeasonWage(experienced, 'eleven', '2026–27', matches, adjustments)?.total || 0);
    const historicalEvents = getCompetitionSummaries(experienced, 'eleven', HISTORY_SEASON, matches, adjustments);
    expect(historicalEvents.find((item) => item.event === 'freshmen-cup')).toMatchObject({ points: 4, total: 90 });
    expect(historicalEvents.reduce((sum, item) => sum + item.total, 0)).toBe(90);
  });

  it('按指定赛事应用自定义工资标准，历史工资不受影响', () => {
    const official = { role: 'referee' as const, refereeId: 'r1', name: '测试裁判' };
    const custom = { 'freshmen-cup': { A: [126, 71, 46], E: [91, 51, 21] } };
    const freshmen = match({ event: 'freshmen-cup', officials: [official] });
    const mens = match({ event: 'mens-pku-cup', competition: '男足北大杯', officials: [official] });
    expect(calculateOfficial(freshmen, official, 'A', custom).baseWage).toBe(126);
    expect(calculateOfficial(mens, official, 'A', custom).baseWage).toBe(125);
    expect(calculateOfficial(match({ event: 'other' as never, competition: '集智计电' }), official, 'A', custom).wage).toBe(0);
    expect(getSeasonWage(referee, 'eleven', '2026–27', [freshmen], [], custom)?.total).toBe(91);
    expect(getSeasonWage(referee, 'eleven', HISTORY_SEASON, [freshmen], [], custom)?.total).toBe(100);
  });

  it('遗留其他赛事不再计算积分、工资、补贴或奖惩', () => {
    const legacyMatch = match({ event: 'other' as never, competition: '集智计电', stage: 'final', bonuses: ['early', 'badWeather'], officials: [{ role: 'referee', refereeId: 'r1', name: '测试裁判', substitute: true }] });
    const official = legacyMatch.officials[0];
    const result = calculateOfficial(legacyMatch, official, 'A');
    expect(result).toMatchObject({ points: 0, baseWage: 0, bonusWage: 0, wage: 0 });
    const legacyAdjustment = { id: 'legacy', refereeId: 'r1', channel: 'eleven' as const, season: '2026–27', event: 'other' as never, date: '2026-11-01', type: 'reward' as const, points: 5, wage: 50, reason: '遗留记录' };
    expect(getSeasonPoints(referee, 'eleven', '2026–27', [legacyMatch], [legacyAdjustment])?.total).toBe(0);
    expect(getSeasonWage(referee, 'eleven', '2026–27', [legacyMatch], [legacyAdjustment])?.total).toBe(0);
  });

  it('本赛季积分不包含历史基础积分', () => {
    const experienced: Referee = { ...referee, channels: { eleven: { ...referee.channels.eleven!, basePoints: 100 } } };
    const matches = [match({ officials: [{ role: 'referee', refereeId: 'r1', name: '测试裁判' }] })];
    expect(getSeasonPoints(experienced, 'eleven', '2026–27', matches, [])).toMatchObject({ matchPoints: 4, adjustmentPoints: 0, total: 4 });
    expect(getChannelSummary(experienced, 'eleven', matches, [])?.points).toBe(104);
  });

  it('赛季中不自动升级，等级仅由后台人工调整', () => {
    const manual: Referee = { ...referee, channels: { eleven: { ...referee.channels.eleven!, basePoints: 100, baseLevel: 'E' } } };
    expect(displayLevel('eleven', 'E', 100)).toBe('B');
    expect(getChannelSummary(manual, 'eleven', [], [])?.level).toBe('E');
    manual.channels.eleven!.levelOverride = 'D';
    expect(getChannelSummary(manual, 'eleven', [], [])?.level).toBe('D');
  });

  it('提示达到升级条件及下一等级积分90%的裁判', () => {
    expect(getUpgradeRecommendation('eleven', 'E', 8.9)).toBeNull();
    expect(getUpgradeRecommendation('eleven', 'E', 9)).toMatchObject({ kind: 'approaching', level: 'D', targetPoints: 10 });
    expect(getUpgradeRecommendation('eleven', 'E', 10)).toMatchObject({ kind: 'ready', level: 'D' });
    expect(getUpgradeRecommendation('eleven', 'E', 100)).toMatchObject({ kind: 'ready', level: 'B' });
    expect(getUpgradeRecommendation('five', 'C', 4.5)).toMatchObject({ kind: 'approaching', level: 'B', targetPoints: 5 });
    expect(getUpgradeRecommendation('five', 'C', 15)).toMatchObject({ kind: 'ready', level: 'A' });
    expect(getUpgradeRecommendation('eleven', 'A', 200)).toBeNull();
  });

  it('按比赛结束时间自动完成，保留取消与手动完成状态', () => {
    const now = new Date('2026-11-01T14:00:00+08:00');
    expect(effectiveMatchStatus(match({ status: 'scheduled', time: '12:00-14:00' }), now)).toBe('completed');
    expect(effectiveMatchStatus(match({ status: 'scheduled', time: '14:00-16:00' }), now)).toBe('scheduled');
    expect(effectiveMatchStatus(match({ status: 'cancelled', time: '12:00-14:00' }), now)).toBe('cancelled');
    expect(effectiveMatchStatus(match({ status: 'completed', date: '2026-11-02' }), now)).toBe('completed');
  });

  it('积分增加可升级，扣分不自动降低历史等级', () => {
    expect(displayLevel('eleven', 'E', 30)).toBe('C');
    expect(displayLevel('eleven', 'A', 20)).toBe('A');
    expect(displayLevel('five', 'C', 15)).toBe('A');
  });
});

describe('岗位参与次数统计', () => {
  const referees = Array.from({ length: 7 }, (_, index) => ({ id: `r${index + 1}`, name: `裁判${index + 1}`, channels: {} }));
  const official = (role: Match['officials'][number]['role'], id: number) => ({ role, refereeId: `r${id}`, name: `裁判${id}` });

  it('按实际执裁时间排除未进行续赛，并在续赛结束后纳入统计', () => {
    const game = match({ status: 'scheduled', officials: [
      { ...official('referee', 1), fraction: 0.5 },
      { ...official('referee', 2), fraction: 0.5, dutyDate: '2026-11-10', dutyTime: '12:00-14:00' },
    ] });
    expect(participationCounts([game], referees, 'eleven', 'referee', '2026–27', 'autumn', new Date('2026-11-02T00:00:00Z'))).toEqual([{ id: 'r1', name: '裁判1', count: 1 }]);
    expect(participationCounts([game], referees, 'eleven', 'referee', '2026–27', 'autumn', new Date('2026-11-11T00:00:00Z'))).toHaveLength(2);
  });

  it('跨学期续赛按实际日期归属，保留同名不同档案并排除空岗位和其他赛事', () => {
    const people = [{ ...referees[0], name: '同名裁判' }, { ...referees[1], name: '同名裁判' }];
    const game = match({ date: '2027-01-31', officials: [
      { ...official('referee', 1), fraction: 0.5 },
      { ...official('referee', 2), fraction: 0.5, dutyDate: '2027-02-06', dutyTime: '12:00-14:00' },
      { role: 'referee', refereeId: null, name: '' },
    ] });
    const other = match({ id: 'other', event: 'other' as never, competition: '其他', officials: [official('referee', 3)] });
    expect(participationCounts([game, other], people, 'eleven', 'referee', '2026–27', 'autumn')).toEqual([{ id: 'r1', name: '同名裁判', count: 1 }]);
    expect(participationCounts([game, other], people, 'eleven', 'referee', '2026–27', 'spring')).toEqual([{ id: 'r2', name: '同名裁判', count: 1 }]);
  });

  it('男足按学期统计，附加助理单独计数且不进入助理排名', () => {
    const games = [
      match({ id: 'a1', officials: [official('referee', 1), official('assistant1', 2), official('additionalAssistant1', 3)] }),
      match({ id: 'a2', date: '2026-11-08', officials: [official('referee', 1), official('assistant2', 2), official('additionalAssistant2', 4)] }),
      match({ id: 'a3', date: '2026-11-15', officials: [official('referee', 3)] }),
      match({ id: 's1', event: 'mens-pku-cup', competition: '男足北大杯', date: '2027-03-01', officials: [official('referee', 2), official('assistant1', 3)] }),
      match({ id: 'cancelled', date: '2027-03-08', status: 'cancelled', officials: [official('referee', 2)] }),
      match({ id: 'future', date: '2999-03-08', status: 'scheduled', officials: [official('referee', 2)] }),
    ];
    expect(participationCounts(games, referees, 'eleven', 'referee', '2026–27', 'autumn')).toEqual([
      { id: 'r1', name: '裁判1', count: 2 }, { id: 'r3', name: '裁判3', count: 1 },
    ]);
    expect(participationCounts(games, referees, 'eleven', 'assistant', '2026–27', 'autumn')).toEqual([{ id: 'r2', name: '裁判2', count: 2 }]);
    expect(participationCounts(games, referees, 'eleven', 'additionalAssistant', '2026–27', 'autumn')).toEqual([
      { id: 'r3', name: '裁判3', count: 1 }, { id: 'r4', name: '裁判4', count: 1 },
    ]);
    expect(participationCounts(games, referees, 'eleven', 'referee', '2026–27', 'spring')).toEqual([{ id: 'r2', name: '裁判2', count: 1 }]);
    expect(participationCounts(games, referees, 'eleven', 'referee', '2025–26', 'autumn')).toEqual([]);
  });

  it('女足一裁、二裁按全学年统计，并列第一名全部保留', () => {
    const games = [
      match({ id: 'f1', channel: 'five', event: 'womens-pku-cup', competition: '女足北大杯', officials: [official('first', 5), official('second', 6)] }),
      match({ id: 'f2', channel: 'five', event: 'womens-pku-cup', competition: '女足北大杯', date: '2027-03-01', officials: [official('first', 5), official('second', 7)] }),
    ];
    expect(participationCounts(games, referees, 'five', 'first', '2026–27')).toEqual([{ id: 'r5', name: '裁判5', count: 2 }]);
    expect(participationCounts(games, referees, 'five', 'second', '2026–27')).toEqual([
      { id: 'r6', name: '裁判6', count: 1 }, { id: 'r7', name: '裁判7', count: 1 },
    ]);
    expect(participationCounts(games, referees, 'five', 'firstSecond', '2026–27')).toEqual([
      { id: 'r5', name: '裁判5', count: 2 }, { id: 'r6', name: '裁判6', count: 1 }, { id: 'r7', name: '裁判7', count: 1 },
    ]);
  });

  it('一裁二裁跨场互换合并累计，同场兼任或重复只计一次且不包含三裁', () => {
    const five = (id: string, officials: Match['officials'], overrides: Partial<Match> = {}) => match({ id, channel: 'five', event: 'womens-pku-cup', competition: '女足北大杯', officials, ...overrides });
    const games = [five('f1', [official('first', 5), official('second', 6)]), five('f2', [official('first', 6), official('second', 5)]), five('f3', [official('first', 7), official('second', 7), official('third', 5)]), five('cancelled', [official('first', 7)], { status: 'cancelled' }), five('future', [official('second', 7)], { status: 'scheduled', date: '2999-11-01' })];
    expect(participationCounts(games, referees, 'five', 'firstSecond', '2026–27')).toEqual([
      { id: 'r5', name: '裁判5', count: 2 }, { id: 'r6', name: '裁判6', count: 2 }, { id: 'r7', name: '裁判7', count: 1 },
    ]);
  });

  it('同场续赛换裁各计一次，同一裁判重复记录不重复计数', () => {
    const game = match({ officials: [
      { ...official('referee', 1), fraction: 0.5 as const },
      { ...official('referee', 2), fraction: 0.5 as const, dutyDate: '2026-11-02', dutyTime: '12:00-13:00' },
      official('assistant1', 3), official('assistant1', 3),
    ] });
    expect(participationCounts([game], referees, 'eleven', 'referee', '2026–27', 'autumn')).toEqual([
      { id: 'r1', name: '裁判1', count: 1 }, { id: 'r2', name: '裁判2', count: 1 },
    ]);
    expect(participationCounts([game], referees, 'eleven', 'assistant', '2026–27', 'autumn')).toEqual([{ id: 'r3', name: '裁判3', count: 1 }]);
  });
});
