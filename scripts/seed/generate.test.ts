import { describe, expect, it } from 'vitest';
import { generate } from './generate';

describe('seed', () => {
  it('est déterministe et ne produit aucune date future', () => {
    const a = generate('2026-12-17');
    const b = generate('2026-12-17');
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    for (const t of a.movements.transactions) expect(t.date <= '2026-12-17').toBe(true);
    for (const v of a.movements.valuations) expect(v.date <= '2026-12-17').toBe(true);
    const ids = a.movements.transactions.map((t) => t.external_id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
