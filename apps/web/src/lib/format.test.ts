import { describe, expect, it } from 'vitest';
import { roundParts } from './format';

describe('roundParts', () => {
  it('les parties arrondies s’additionnent au total arrondi', () => {
    const r = roundParts('1000.24', ['600.52', '399.72']);
    expect(r).toEqual({ total: '1000', parts: ['600', '400'] });
  });
  it('sans écart, arrondi ordinaire', () => {
    expect(roundParts('10.40', ['6.20', '4.20']).parts).toEqual(['6', '4']);
  });
  it('valeurs négatives', () => {
    const r = roundParts('120.44', ['300.28', '-179.84']);
    expect(r.total).toBe('120');
    expect(Number(r.parts[0]) + Number(r.parts[1])).toBe(120);
  });
});
