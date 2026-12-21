import { ParentSize } from '@visx/responsive';
import { scaleBand, scaleLinear } from '@visx/scale';
import { LinePath } from '@visx/shape';
import { curveMonotoneX } from '@visx/curve';
import { useState } from 'react';
import type { CashflowTrendT } from '@popoche/core';
import {
  MASK,
  formatMoney,
  formatMonth,
  formatPct,
  formatShortMonth,
  toNumber,
} from '../lib/format';
import { usePrefs } from '../lib/prefs';

/**
 * Tendance 12 mois : barres revenus / dépenses par mois + courbe du taux d'épargne,
 * sur sa propre échelle (axe de droite, clairement étiqueté).
 */
export function Trend({ data, height = 260 }: { data: CashflowTrendT['months']; height?: number }) {
  return (
    <div style={{ height }} className="w-full">
      <ParentSize debounceTime={50}>
        {({ width }) => (width > 0 ? <Inner data={data} width={width} height={height} /> : null)}
      </ParentSize>
    </div>
  );
}

function compact(v: number) {
  return Math.abs(v) >= 1000
    ? `${(v / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })}\u202Fk`
    : `${Math.round(v)}`;
}

function Inner({
  data,
  width,
  height,
}: {
  data: CashflowTrendT['months'];
  width: number;
  height: number;
}) {
  const { discreet } = usePrefs();
  const [hover, setHover] = useState<number | null>(null);
  const m = { top: 28, right: 44, bottom: 28, left: 40 };
  const w = width - m.left - m.right;
  const h = height - m.top - m.bottom;
  const x = scaleBand({ domain: data.map((d) => d.month), range: [0, w], padding: 0.28 });
  const maxAmount = Math.max(
    ...data.flatMap((d) => [toNumber(d.income.amount), toNumber(d.expenses.amount)]),
    1,
  );
  const y = scaleLinear({ domain: [0, maxAmount], range: [h, 0], nice: 4 });
  const rates = data.map((d) =>
    d.savings_rate_pct === null ? null : toNumber(d.savings_rate_pct),
  );
  const definedRates = rates.filter((r): r is number => r !== null);
  const rMin = Math.min(0, ...definedRates);
  const rMax = Math.max(50, ...definedRates);
  const yr = scaleLinear({ domain: [rMin, rMax], range: [h, 0], nice: 4 });
  const bw = x.bandwidth() / 2;
  const sel = hover !== null ? data[hover] : null;

  return (
    <div className="relative">
      <svg
        width={width}
        height={height}
        role="img"
        aria-label="Revenus et dépenses des 12 derniers mois, avec le taux d’épargne"
        className="block"
      >
        <g transform={`translate(${m.left},${m.top})`}>
          {y.ticks(4).map((t) => (
            <g key={t}>
              <line x1={0} x2={w} y1={y(t)} y2={y(t)} stroke="var(--chart-grid)" />
              <text
                x={-8}
                y={y(t)}
                dy="0.32em"
                textAnchor="end"
                className="num fill-[var(--text-3)] text-xs"
              >
                {discreet ? '••' : compact(t)}
              </text>
            </g>
          ))}
          {yr.ticks(4).map((t) => (
            <text
              key={t}
              x={w + 8}
              y={yr(t)}
              dy="0.32em"
              className="num fill-[var(--accent)] text-xs"
            >
              {t}%
            </text>
          ))}
          <text x={w + 40} y={-16} textAnchor="end" className="fill-[var(--accent)] text-xs">
            Taux d’épargne
          </text>
          {data.map((d, i) => (
            <g
              key={d.month}
              onPointerEnter={() => setHover(i)}
              onPointerLeave={() => setHover(null)}
            >
              <rect
                x={x(d.month)! - 4}
                y={0}
                width={x.bandwidth() + 8}
                height={h}
                fill={hover === i ? 'var(--surface-2)' : 'transparent'}
              />
              <rect
                x={x(d.month)!}
                y={y(toNumber(d.income.amount))}
                width={bw - 1}
                height={Math.max(0, h - y(toNumber(d.income.amount)))}
                rx={2}
                fill="var(--gain)"
                opacity={0.8}
              />
              <rect
                x={x(d.month)! + bw + 1}
                y={y(toNumber(d.expenses.amount))}
                width={bw - 1}
                height={Math.max(0, h - y(toNumber(d.expenses.amount)))}
                rx={2}
                fill="var(--loss)"
                opacity={0.7}
              />
              {(width >= 560 || (data.length - 1 - i) % 2 === 0) && (
                <text
                  x={x(d.month)! + x.bandwidth() / 2}
                  y={h + 18}
                  textAnchor="middle"
                  className="fill-[var(--text-3)] text-xs"
                >
                  {formatShortMonth(d.month)}
                </text>
              )}
            </g>
          ))}
          <LinePath
            data={data.map((d, i) => ({ d, r: rates[i] }))}
            defined={(p) => p.r !== null && p.r !== undefined}
            x={(p) => x(p.d.month)! + x.bandwidth() / 2}
            y={(p) => yr(p.r ?? 0)}
            stroke="var(--accent)"
            strokeWidth={1.75}
            curve={curveMonotoneX}
          />
          {data.map((d, i) =>
            rates[i] === null ? null : (
              <circle
                key={d.month}
                cx={x(d.month)! + x.bandwidth() / 2}
                cy={yr(rates[i]!)}
                r={2.5}
                fill="var(--surface)"
                stroke="var(--accent)"
                strokeWidth={1.5}
              />
            ),
          )}
        </g>
      </svg>
      {sel && (
        <div className="pointer-events-none absolute top-0 right-12 rounded-md border border-line bg-surface px-3 py-2 text-xs shadow-pop">
          <div className="mb-1 font-medium capitalize">{formatMonth(sel.month)}</div>
          <div className="num text-gain">
            Revenus {discreet ? MASK : formatMoney(sel.income.amount, { decimals: 0 })}
          </div>
          <div className="num text-loss">
            Dépenses {discreet ? MASK : formatMoney(sel.expenses.amount, { decimals: 0 })}
          </div>
          <div className="num text-accent">Taux d’épargne {formatPct(sel.savings_rate_pct)}</div>
        </div>
      )}
    </div>
  );
}
