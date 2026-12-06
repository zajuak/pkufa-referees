import { getSeasonWage } from './calculations.ts';
import { getMatchEvent } from './competitions.ts';
import type { CompetitionEvent, DataStore, WageStandards } from './types.ts';

const money = (value: number) => Number(value.toFixed(2));

/** Current tournament liability, using the same contributions as payroll export. */
export function eventWageSummary(data: DataStore, event: CompetitionEvent, season = data.meta.season, standards: WageStandards | undefined = data.wageStandards) {
  const channel = event === 'womens-pku-cup' ? 'five' : 'eleven';
  const matches = new Map(data.matches.map(match => [match.id, match]));
  const totals = { baseWage: 0, bonusWage: 0, rewardWage: 0, deductedWage: 0, total: 0 };
  for (const referee of data.referees) {
    const wage = getSeasonWage(referee, channel, season, data.matches, data.adjustments, standards);
    if (!wage) continue;
    const contributions = wage.contributions.filter(item => getMatchEvent(item.match) === event);
    const adjustments = wage.adjustments.filter(item => {
      const linked = item.matchId ? matches.get(item.matchId) : undefined;
      return (item.event || (linked ? getMatchEvent(linked) : null)) === event;
    });
    const base = contributions.reduce((sum, item) => sum + item.baseWage, 0);
    const bonus = contributions.reduce((sum, item) => sum + item.bonusWage, 0);
    const rewards = adjustments.reduce((sum, item) => sum + Math.max(0, item.wage), 0);
    const deductions = adjustments.reduce((sum, item) => sum + Math.max(0, -item.wage), 0);
    totals.baseWage += money(base); totals.bonusWage += money(bonus);
    totals.rewardWage += money(rewards); totals.deductedWage += money(deductions);
    totals.total += money(base + bonus + rewards - deductions);
  }
  return Object.fromEntries(Object.entries(totals).map(([key, value]) => [key, money(value)])) as typeof totals;
}
