import { curveMonotoneX, curveStepAfter } from '@visx/curve';
import { localPoint } from '@visx/event';
import { LinearGradient } from '@visx/gradient';
import { ParentSize } from '@visx/responsive';
import { scaleLinear, scaleTime } from '@visx/scale';
import { AreaClosed, LinePath } from '@visx/shape';
import { useId, useMemo, useState, type KeyboardEvent, type PointerEvent } from 'react';
import {
  MASK,
  formatFullDay,
  formatHour,
  formatMoney,
  formatMonthYearShort,
  formatMonthYY,
  formatDay,
  toNumber,
} from '../lib/format';
import { usePrefs } from '../lib/prefs';

interface Point {
  t: string;
  value: string;
  /** Capital apporté (ligne pointillée) ; l'écart avec `value` est la performance. */
  contributed?: string | null;
}

function compact(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1_000_000)
    return `${(v / 1_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })}\u202FM€`;
  if (abs >= 1_000) return `${Math.round(v / 1_000).toLocaleString('fr-FR')}\u202Fk€`;
  return `${Math.round(v).toLocaleString('fr-FR')}\u202F€`;
}

/**
 * Courbe d'évolution : une série, aire au dégradé très léger, réticule au survol/toucher/clavier.
 * Si chaque point porte `contributed`, une ligne pointillée « capital apporté » remplace la ligne de référence.
 */
export function LineChart(props: {
  points: Point[];
  startValue: string;
  granularity: 'heure' | 'jour' | 'semaine';
  height: number;
  label: string;
  animateKey: string;
}) {
  return (
    <div style={{ height: props.height }} className="w-full">
      <ParentSize debounceTime={50}>
        {({ width }) => (width > 0 ? <Inner {...props} width={width} /> : null)}
      </ParentSize>
    </div>
  );
}

function Inner({
  points,
  startValue,
  granularity,
  height,
  width,
  label,
  animateKey,
}: Parameters<typeof LineChart>[0] & { width: number }) {
  const { discreet } = usePrefs();
  const gid = useId().replace(/:/g, '');
  const [active, setActive] = useState<number | null>(null);
  const margin = { top: 12, right: 56, bottom: 28, left: 0 };
  const innerW = Math.max(0, width - margin.left - margin.right);
  const innerH = Math.max(0, height - margin.top - margin.bottom);

  const data = useMemo(
    () =>
      points.map((p) => ({
        date: new Date(p.t.length === 10 ? `${p.t}T12:00:00Z` : p.t),
        v: toNumber(p.value),
        c: p.contributed == null ? null : toNumber(p.contributed),
        raw: p,
      })),
    [points],
  );
  const ref = toNumber(startValue);
  const hasContrib = data.length > 0 && data.every((d) => d.c !== null);

  const { x, y, yTicks, xTicks, showRef } = useMemo(() => {
    const values = data.map((d) => d.v);
    const dataMin = Math.min(...values);
    const dataMax = Math.max(...values);
    if (hasContrib) values.push(...data.map((d) => d.c!));
    // La ligne de référence n'élargit l'échelle que si elle reste proche des données (pas pour TOUT, départ à 0).
    else if (
      ref >= dataMin - (dataMax - dataMin) * 0.5 &&
      ref <= dataMax + (dataMax - dataMin) * 0.5
    )
      values.push(ref);
    let min = Math.min(...values);
    let max = Math.max(...values);
    const pad = (max - min || Math.abs(max) || 1) * 0.08;
    min -= pad;
    max += pad;
    const xs = scaleTime({
      domain: [data[0]?.date ?? new Date(), data[data.length - 1]?.date ?? new Date()],
      range: [0, innerW],
    });
    const ys = scaleLinear({ domain: [min, max], range: [innerH, 0], nice: 4 });
    return {
      x: xs,
      y: ys,
      yTicks: ys.ticks(4),
      xTicks: xs.ticks(width < 520 ? 3 : 5),
      showRef: !hasContrib && values.length > data.length,
    };
  }, [data, ref, hasContrib, innerW, innerH, width]);

  if (data.length < 2) return null;

  const pick = (px: number) => {
    const date = x.invert(px - margin.left);
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < data.length; i++) {
      const d = Math.abs(data[i]!.date.getTime() - date.getTime());
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    setActive(best);
  };
  const onPointer = (e: PointerEvent<SVGRectElement>) => {
    const p = localPoint(e);
    if (p) pick(p.x);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      setActive((a) => {
        const cur = a ?? data.length - 1;
        return Math.max(0, Math.min(data.length - 1, cur + (e.key === 'ArrowRight' ? 1 : -1)));
      });
    } else if (e.key === 'Escape') setActive(null);
  };

  const a = active !== null ? data[active] : null;
  const spanDays = (data[data.length - 1]!.date.getTime() - data[0]!.date.getTime()) / 86_400_000;
  const xLabel = (d: Date) =>
    granularity === 'heure'
      ? formatHour(d.toISOString())
      : spanDays > 200
        ? width < 520
          ? formatMonthYY(d.toISOString())
          : formatMonthYearShort(d.toISOString())
        : formatDay(d.toISOString().slice(0, 10));
  const last = data[data.length - 1]!;
  const summary = `${label} : de ${discreet ? MASK : formatMoney(data[0]!.raw.value, { decimals: 0 })} à ${discreet ? MASK : formatMoney(last.raw.value, { decimals: 0 })}. Flèches gauche et droite pour parcourir.`;

  return (
    <svg
      width={width}
      height={height}
      role="img"
      aria-label={summary}
      tabIndex={0}
      onKeyDown={onKey}
      onBlur={() => setActive(null)}
      className="block overflow-visible outline-none focus-visible:outline-none"
    >
      <LinearGradient
        id={`area-${gid}`}
        from="var(--chart-line)"
        to="var(--chart-line)"
        fromOpacity={0.09}
        toOpacity={0}
      />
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
              {discreet ? '••' : compact(t)}
            </text>
          </g>
        ))}
        {showRef && (
          <line
            x1={0}
            x2={innerW}
            y1={y(ref)}
            y2={y(ref)}
            stroke="var(--text-3)"
            strokeWidth={1}
            strokeDasharray="2 4"
            opacity={0.7}
          />
        )}
        <g key={animateKey}>
          {hasContrib && (
            <LinePath
              data={data}
              x={(d) => x(d.date)}
              y={(d) => y(d.c!)}
              stroke="var(--text-3)"
              strokeWidth={1.25}
              strokeDasharray="3 4"
              curve={curveStepAfter}
              className="fade-in"
              aria-hidden
            />
          )}
          <AreaClosed
            data={data}
            x={(d) => x(d.date)}
            y={(d) => y(d.v)}
            yScale={y}
            fill={`url(#area-${gid})`}
            curve={curveMonotoneX}
            className="fade-in"
          />
          <LinePath
            data={data}
            x={(d) => x(d.date)}
            y={(d) => y(d.v)}
            stroke="var(--chart-line)"
            strokeWidth={1.75}
            curve={curveMonotoneX}
            strokeLinejoin="round"
            pathLength={1}
            className="draw-line"
          />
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
          <g pointerEvents="none">
            <line
              x1={x(a.date)}
              x2={x(a.date)}
              y1={0}
              y2={innerH}
              stroke="var(--text-3)"
              strokeWidth={1}
            />
            <circle
              cx={x(a.date)}
              cy={y(a.v)}
              r={4}
              fill="var(--surface)"
              stroke="var(--chart-line)"
              strokeWidth={1.75}
            />
          </g>
        )}
        <rect
          width={innerW}
          height={innerH}
          fill="transparent"
          onPointerMove={onPointer}
          onPointerDown={onPointer}
          onPointerLeave={() => setActive(null)}
          style={{ touchAction: 'pan-y' }}
        />
      </g>
      {a && (
        <foreignObject
          x={Math.min(Math.max(x(a.date) + margin.left - 80, 0), width - 160)}
          y={0}
          width={160}
          height={hasContrib ? 64 : 46}
          pointerEvents="none"
        >
          <div className="rounded-md border border-line bg-surface/95 px-2 py-1 text-center shadow-pop">
            <div className="num text-sm font-semibold">
              {discreet ? MASK : formatMoney(a.raw.value, { decimals: 0 })}
            </div>
            {hasContrib && (
              <div className="num text-xs text-ink-2">
                apporté {discreet ? MASK : formatMoney(a.raw.contributed!, { decimals: 0 })}
              </div>
            )}
            <div className="text-xs text-ink-3">
              {granularity === 'heure' ? formatHour(a.raw.t) : formatFullDay(a.raw.t)}
            </div>
          </div>
        </foreignObject>
      )}
    </svg>
  );
}
