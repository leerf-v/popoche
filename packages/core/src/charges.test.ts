import { describe, expect, it } from 'vitest';
import { assignPayments, dueDates, inferDueDay, inferDueMonth, type DueRule } from './charges';

const monthly: DueRule = { frequency: 'mensuel', dueDay: 1 };
const pay = (id: string, date: string, amount = '960') => ({ id, date, amount });
const dues = (rule: DueRule, ...ps: { id: string; date: string; amount: string }[]) => {
  const a = assignPayments(ps, rule);
  return ps.map((p) => a.get(p.id)!.due);
};

describe('charges récurrentes : rattachement à l’échéance (D91)', () => {
  it('payé d’avance, à cheval sur deux mois : le loyer du 30/11 couvre décembre', () => {
    expect(
      dues(monthly, pay('a', '2026-09-30'), pay('b', '2026-11-04'), pay('c', '2026-11-30')),
    ).toEqual(['2026-10-01', '2026-11-01', '2026-12-01']);
  });

  it('en retard : rattaché à l’échéance passée', () => {
    expect(dues(monthly, pay('a', '2026-03-10'))).toEqual(['2026-03-01']);
  });

  it('deux paiements le même mois : le second va à l’échéance voisine libre', () => {
    expect(dues(monthly, pay('a', '2026-01-01'), pay('b', '2026-01-30'))).toEqual([
      '2026-01-01',
      '2026-02-01',
    ]);
  });

  it('paiement en plus, sans échéance libre dans la fenêtre', () => {
    expect(
      dues(monthly, pay('a', '2026-01-01'), pay('b', '2026-01-02'), pay('c', '2026-01-03')),
    ).toEqual(['2026-01-01', null, null]);
  });

  it('paiement en plusieurs fois : les paiements de la période s’additionnent', () => {
    expect(
      dues(
        { ...monthly, split: true },
        pay('a', '2026-01-01', '480'),
        pay('b', '2026-01-03', '480'),
      ),
    ).toEqual(['2026-01-01', '2026-01-01']);
  });

  it('remboursement : rattaché à l’échéance la plus proche, sans la prendre', () => {
    expect(
      dues(
        monthly,
        pay('a', '2026-01-01'),
        pay('r', '2026-01-06', '-71.40'),
        pay('b', '2026-02-02'),
      ),
    ).toEqual(['2026-01-01', '2026-01-01', '2026-02-01']);
  });

  it('début en milieu de mois, et février pour une échéance le 30', () => {
    expect(dues(monthly, pay('a', '2026-01-15'))).toEqual(['2026-01-01']);
    expect(dues({ frequency: 'mensuel', dueDay: 30 }, pay('a', '2026-02-27'))).toEqual([
      '2026-02-28',
    ]);
  });

  it('annuel et trimestriel : jour et mois d’échéance', () => {
    const annual: DueRule = { frequency: 'annuel', dueDay: 15, dueMonth: 3 };
    expect(dues(annual, pay('a', '2025-03-14', '120'), pay('b', '2026-03-20', '125'))).toEqual([
      '2025-03-15',
      '2026-03-15',
    ]);
    expect(
      dueDates({ frequency: 'trimestriel', dueDay: 5, dueMonth: 2 }, '2026-01-01', '2026-06-30'),
    ).toContain('2026-05-05');
  });

  it('jour et mois habituels : médiane circulaire (30 et 1 donnent le 31, pas le 15)', () => {
    expect(
      inferDueDay(['2026-01-30', '2026-03-01', '2026-03-31', '2026-05-01', '2026-05-30']),
    ).toBe(31);
    expect(inferDueDay(['2026-01-05', '2026-02-06', '2026-03-04'])).toBe(5);
    expect(inferDueMonth(['2024-12-20', '2025-12-28', '2027-01-03'])).toBe(12);
  });
});
