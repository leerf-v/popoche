import { curveMonotoneX } from '@visx/curve';
import { localPoint } from '@visx/event';
import { ParentSize } from '@visx/responsive';
import { scaleLinear, scaleTime } from '@visx/scale';
import { Area, LinePath } from '@visx/shape';
import { useMemo, type KeyboardEvent, type PointerEvent } from 'react';
import {
  MASK,
  formatDay,
  formatFullDay,
  formatMoney,
  formatMonthYY,
  formatMonthYearShort,
  toNumber,
} from '../lib/format';
import { usePrefs } from '../lib/prefs';

export interface StackSeries {
  key: string;
  name: string;
  /** Couleur d'affichage (déjà nuancée pour les lignes d'une classe). */
  fill: string;
  clickable: boolean;
}

export interface StackPoint {
  t: string;
  total: string;
  values: string[];
  pcts: string[];
}

export type StackUnit = 'eur' | 'pct';

function compact(v: number, unit: StackUnit): string {
  if (unit === 'pct') return `${Math.round(v)}\u202F%`;
  const abs = Math.abs(v);
  if (abs >= 1_000_000)
    return `${(v / 1_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })}\u202FM€`;
  if (abs >= 1_000) return `${Math.round(v / 1_000).toLocaleString('fr-FR')}\u202Fk€`;
  return `${Math.round(v).toLocaleString('fr-FR')}\u202F€`;
}

/**
 * Aires empilées : une bande par série (classe ou ligne), en euros ou en part du total.
 * Survol : réticule + bande sous le curseur mise en avant ; clic sur une bande cliquable = exploration.
 * L'index survolé et la bande en avant sont remontés au parent (légende synchronisée).
 */
export function StackedChart(props: {
  series: StackSeries[];
  points: StackPoint[];
  unit: StackUnit;
  height: number;
  label: string;
  animateKey: string;
  active: number | null;
  onActive: (i: number | null) => void;
  highlight: string | null;
  onHighlight: (key: string | null) => void;
  onSelect: (key: string) => void;
}) {
  return (
    <div style={{ height: props.height }} className="w-full">
      <ParentSize debounceTime={50}>
        {({ width }) => (width > 0 ? <Inner {...props} width={width} /> : null)}
      </ParentSize>
    </div>
  );
}

interface Row {
  date: Date;
  raw: StackPoint;
  /** Bornes [y0, y1] de chaque série dans la pile. */
  bands: [number, number][];
}

function Inner({
  series,
  points,
  unit,
  height,
  width,
  label,
  animateKey,
  active,
  onActive,
  highlight,
  onHighlight,
  onSelect,
}: Parameters<typeof StackedChart>[0] & { width: number }) {
  const { discreet } = usePrefs();
  const margin = { top: 12, right: 56, bottom: 28, left: 0 };
  const innerW = Math.max(0, width - margin.left - margin.right);
  const innerH = Math.max(0, height - margin.top - margin.bottom);

  const rows: Row[] = useMemo(
    () =>
      points.map((p) => {
        // Empilement dans l'ordre : une valeur négative (découvert) réduit la pile sans la
        // déplacer sous zéro, pour garder des bandes continues.
        let cum = 0;
        const src = unit === 'pct' ? p.pcts : p.values;
        const bands = src.map((s): [number, number] => {
          const v = toNumber(s);
          const b: [number, number] = [cum, cum + v];
          cum += v;
          return b;
        });
        return { date: new Date(`${p.t}T12:00:00Z`), raw: p, bands };
      }),
    [points, unit],
  );

  const { x, y, yTicks, xTicks } = useMemo(() => {
    let min = 0;
    let max = unit === 'pct' ? 100 : 0;
    for (const r of rows)
      for (const [a, b] of r.bands) {
        min = Math.min(min, a, b);
        max = Math.max(max, a, b);
      }
    if (unit === 'eur') max += (max - min || 1) * 0.06;
    const xs = scaleTime({
      domain: [rows[0]?.date ?? new Date(), rows[rows.length - 1]?.date ?? new Date()],
      range: [0, innerW],
    });
    const ys = scaleLinear({
      domain: [min, max],
      range: [innerH, 0],
      nice: unit === 'eur' ? 4 : false,
    });
    return {
      x: xs,
      y: ys,
      yTicks: unit === 'pct' ? [0, 25, 50, 75, 100] : ys.ticks(4),
      xTicks: xs.ticks(width < 520 ? 3 : 5),
    };
  }, [rows, unit, innerW, innerH, width]);

  if (rows.length < 2) return null;

  const nearest = (px: number) => {
    const date = x.invert(px);
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < rows.length; i++) {
      const d = Math.abs(rows[i]!.date.getTime() - date.getTime());
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  };
  const bandAt = (i: number, py: number): string | null => {
    const v = y.invert(py);
    const r = rows[i]!;
    for (let s = 0; s < series.length; s++) {
      const [a, b] = r.bands[s]!;
      if (v >= Math.min(a, b) && v <= Math.max(a, b) && a !== b) return series[s]!.key;
    }
    return null;
  };
  const onPointer = (e: PointerEvent<SVGRectElement>) => {
    const p = localPoint(e);
    if (!p) return;
    const i = nearest(p.x - margin.left);
    onActive(i);
    onHighlight(bandAt(i, p.y - margin.top));
  };
  const onClick = (e: PointerEvent<SVGRectElement>) => {
    const p = localPoint(e);
    if (!p) return;
    const key = bandAt(nearest(p.x - margin.left), p.y - margin.top);
    const s = series.find((v) => v.key === key);
    if (s?.clickable) onSelect(s.key);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const cur = active ?? rows.length - 1;
      onActive(Math.max(0, Math.min(rows.length - 1, cur + (e.key === 'ArrowRight' ? 1 : -1))));
    } else if (e.key === 'Escape') onActive(null);
  };

  const spanDays = (rows[rows.length - 1]!.date.getTime() - rows[0]!.date.getTime()) / 86_400_000;
  const xLabel = (d: Date) =>
    spanDays > 200
      ? width < 520
        ? formatMonthYY(d.toISOString())
        : formatMonthYearShort(d.toISOString())
      : formatDay(d.toISOString().slice(0, 10));
  const a = active !== null ? rows[active] : null;
  const hoveredClickable = series.find((s) => s.key === highlight)?.clickable ?? false;
  const last = rows[rows.length - 1]!.raw;
  const summary = `${label} : ${series.length} séries, total ${discreet ? MASK : formatMoney(last.total, { decimals: 0 })} au ${formatFullDay(last.t)}. Flèches gauche et droite pour parcourir.`;

  return (
    <svg
      width={width}
      height={height}
      role="img"
      aria-label={summary}
      tabIndex={0}
      onKeyDown={onKey}
      onBlur={() => onActive(null)}
      className="block overflow-visible outline-none focus-visible:outline-none"
    >
      <g transform={`translate(${margin.left},${margin.top})`}>
        {yTicks.map((t) => (
          <g key={t}>
            <line
              x1={0}
              x2={innerW}
              y1={y(t)}
              y2={y(t)}
              stroke="var(--chart-grid)"
              strokeWidth={1}
            />
            <text x={innerW + 10} y={y(t)} dy="0.32em" className="num fill-[var(--text-3)] text-xs">
              {discreet && unit === 'eur' ? '••' : compact(t, unit)}
            </text>
          </g>
        ))}
        <g key={animateKey} className="fade-in">
          {series.map((s, si) => {
            const dim = highlight !== null && highlight !== s.key;
            return (
              <g
                key={s.key}
                style={{
                  opacity: dim ? 0.28 : 1,
                  transition: 'opacity var(--duration-fast) var(--ease)',
                }}
              >
                <Area
                  data={rows}
                  x={(r) => x(r.date)}
                  y0={(r) => y(r.bands[si]![0])}
                  y1={(r) => y(r.bands[si]![1])}
                  curve={curveMonotoneX}
                  style={{ fill: s.fill }}
                />
                <LinePath
                  data={rows}
                  x={(r) => x(r.date)}
                  y={(r) => y(r.bands[si]![1])}
                  curve={curveMonotoneX}
                  stroke="var(--surface)"
                  strokeOpacity={0.9}
                  strokeWidth={1}
                />
              </g>
            );
          })}
        </g>
        {xTicks.map((t) => (
          <text
            key={t.getTime()}
            x={x(t)}
            y={innerH + 20}
            textAnchor={x(t) < 32 ? 'start' : x(t) > innerW - 32 ? 'end' : 'middle'}
            className="num fill-[var(--text-3)] text-xs"
          >
            {xLabel(t)}
          </text>
        ))}
        {a && (
          <line
            x1={x(a.date)}
            x2={x(a.date)}
            y1={0}
            y2={innerH}
            stroke="var(--text)"
            strokeOpacity={0.45}
            strokeWidth={1}
            pointerEvents="none"
          />
        )}
        <rect
          width={innerW}
          height={innerH}
          fill="transparent"
          onPointerMove={onPointer}
          onPointerDown={onPointer}
          onClick={onClick}
          onPointerLeave={() => {
            onActive(null);
            onHighlight(null);
          }}
          style={{ touchAction: 'pan-y', cursor: hoveredClickable ? 'pointer' : 'crosshair' }}
        />
      </g>
      {a && (
        <foreignObject
          x={Math.min(Math.max(x(a.date) + margin.left - 80, 0), width - 160)}
          y={0}
          width={160}
          height={46}
          pointerEvents="none"
        >
          <div className="rounded-md border border-line bg-surface/95 px-2 py-1 text-center shadow-pop">
            <div className="num text-sm font-semibold">
              {discreet ? MASK : formatMoney(a.raw.total, { decimals: 0 })}
            </div>
            <div className="text-xs text-ink-3">{formatFullDay(a.raw.t)}</div>
          </div>
        </foreignObject>
      )}
    </svg>
  );
}

/** Nuances d'une couleur de classe pour distinguer ses lignes (alternance clair / foncé). */
const STEPS = [100, 70, 86, 56, 78, 46, 92, 62];
export function shade(color: string, index: number): string {
  const w = STEPS[index % STEPS.length]!;
  return w === 100 ? color : `color-mix(in oklab, ${color} ${w}%, var(--surface))`;
}
export const REST_FILL = 'color-mix(in oklab, var(--text-3) 22%, var(--surface))';
