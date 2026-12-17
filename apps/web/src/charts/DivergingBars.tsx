import { Pct } from '../components/ui';
import { toNumber } from '../lib/format';

export interface DivergingRow {
  id: string;
  name: string;
  sub: string | null;
  value: string | null;
}

/** Barres divergentes autour de 0, triées ; valeur écrite au bout de chaque barre. */
export function DivergingBars({ rows, label }: { rows: DivergingRow[]; label: string }) {
  const defined = rows.filter((r): r is DivergingRow & { value: string } => r.value !== null);
  const max = Math.max(...defined.map((r) => Math.abs(toNumber(r.value))), 0.01);
  return (
    <div role="list" aria-label={label} className="flex flex-col">
      {defined.map((r, i) => {
        const v = toNumber(r.value);
        const w = (Math.abs(v) / max) * 50;
        const positive = v >= 0;
        return (
          <div
            role="listitem"
            key={r.id}
            className="grid grid-cols-[minmax(0,180px)_1fr] items-center gap-3 py-1.5 sm:grid-cols-[minmax(0,240px)_1fr] fade-in"
            style={{ animationDelay: `${Math.min(i * 12, 240)}ms` }}
          >
            <div className="min-w-0">
              <div className="truncate text-sm font-medium">{r.name}</div>
              {r.sub && <div className="truncate text-xs text-ink-3">{r.sub}</div>}
            </div>
            <div className="relative h-6">
              <div aria-hidden className="absolute top-0 bottom-0 left-1/2 w-px bg-line-strong" />
              <div
                aria-hidden
                className={
                  positive
                    ? 'absolute top-1 bottom-1 rounded-r-[3px] bg-gain/75'
                    : 'absolute top-1 bottom-1 rounded-l-[3px] bg-loss/75'
                }
                style={
                  positive ? { left: '50%', width: `${w}%` } : { right: '50%', width: `${w}%` }
                }
              />
              <div
                className="absolute top-0 bottom-0 flex items-center"
                style={
                  positive
                    ? { left: `calc(50% + ${w}% + 6px)` }
                    : { right: `calc(50% + ${w}% + 6px)` }
                }
              >
                <Pct value={r.value} colored className="text-xs font-medium" />
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
