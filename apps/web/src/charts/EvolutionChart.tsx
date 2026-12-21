import { curveMonotoneX } from '@visx/curve';
import { localPoint } from '@visx/event';
import { LinearGradient } from '@visx/gradient';
import { ParentSize } from '@visx/responsive';
import { scaleLinear, scaleTime } from '@visx/scale';
import { AreaClosed, Area, LinePath } from '@visx/shape';
import { useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import {
  MASK,
  formatDay,
  formatFullDay,
  formatHour,
  formatMoney,
  formatMonthYY,
  formatMonthYearShort,
  toNumber,
} from '../lib/format';
import { usePrefs } from '../lib/prefs';
import { useTween } from '../lib/useTween';

export interface LinePoint {
  t: string;
  value: string;
  /** Patrimoine sans rendement (valeur de début + flux nets cumulés) ; null en 1J. */
  contributed: string | null;
}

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

export interface StackData {
  series: StackSeries[];
  points: StackPoint[];
  unit: StackUnit;
  /** La courbe totale reste-t-elle lisible sur cette pile (même grandeur, même niveau) ? */
  withLine: boolean;
  /** Change quand la pile doit se redessiner (période, classe, unité). */
  key: string;
}

function compact(v: number, unit: StackUnit): string {
  if (unit === 'pct') return `${Math.round(v)}\u202F%`;
  const abs = Math.abs(v);
  if (abs >= 1_000_000)
    return `${(v / 1_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })}\u202FM€`;
  if (abs >= 1_000) return `${Math.round(v / 1_000).toLocaleString('fr-FR')}\u202Fk€`;
  return `${Math.round(v).toLocaleString('fr-FR')}\u202F€`;
}

const niced = (min: number, max: number): [number, number] => {
  const d = scaleLinear({ domain: [min, max], nice: 4 }).domain();
  return [d[0]!, d[1]!];
};
const toDate = (t: string) => new Date(t.length === 10 ? `${t}T12:00:00Z` : t);

/**
 * Évolution du patrimoine : une seule surface pour la vue Total et la vue Détail.
 * Total : courbe du patrimoine et, en trait fin, le patrimoine sans rendement (l'écart est le rendement).
 * Détail : les aires empilées se dessinent de gauche à droite sous la courbe, qui reste en place ;
 * l'axe glisse sans saut quand la vue l'exige. Survol : réticule ; en Détail, bande mise en avant
 * et clic pour explorer une classe.
 */
export function EvolutionChart(props: {
  line: { points: LinePoint[]; startValue: string; granularity: 'heure' | 'jour' | 'semaine' };
  stack: StackData | null;
  height: number;
  label: string;
  /** Change quand la courbe doit se retracer (période, série). */
  lineKey: string;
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

function Inner({
  line,
  stack,
  height,
  width,
  label,
  lineKey,
  active,
  onActive,
  highlight,
  onHighlight,
  onSelect,
}: Parameters<typeof EvolutionChart>[0] & { width: number }) {
  const { discreet } = usePrefs();
  const gid = useId().replace(/:/g, '');
  const [hover, setHover] = useState<number | null>(null);
  // Étroit (mobile) : le tracé prend toute la largeur, les graduations passent en surimpression.
  const inset = width < 560;
  const margin = { top: inset ? 22 : 12, right: inset ? 0 : 56, bottom: 28, left: 0 };
  const innerW = Math.max(0, width - margin.left - margin.right);
  const innerH = Math.max(0, height - margin.top - margin.bottom);

  // La pile reste affichée le temps de s'effacer quand on revient au Total.
  const lastStack = useRef<StackData | null>(stack);
  if (stack) lastStack.current = stack;
  const detail = stack !== null;
  const shownStack = stack ?? lastStack.current;

  const lineData = useMemo(
    () =>
      line.points.map((p) => ({
        date: toDate(p.t),
        v: toNumber(p.value),
        c: p.contributed === null ? null : toNumber(p.contributed),
        raw: p,
      })),
    [line.points],
  );
  const withContrib = lineData.length > 0 && lineData.every((d) => d.c !== null);
  const ref = toNumber(line.startValue);

  const rows = useMemo(
    () =>
      (shownStack?.points ?? []).map((p) => {
        // Empilement dans l'ordre : une valeur négative (découvert) réduit la pile sans la
        // déplacer sous zéro, pour garder des bandes continues.
        const stackUp = (src: string[]) => {
          let cum = 0;
          return src.map((s): [number, number] => {
            const v = toNumber(s);
            const b: [number, number] = [cum, cum + v];
            cum += v;
            return b;
          });
        };
        // Les deux unités sont gardées : le passage € ↔ % fait glisser chaque bande de l'une à l'autre.
        return { date: toDate(p.t), raw: p, eur: stackUp(p.values), pct: stackUp(p.pcts) };
      }),
    [shownStack],
  );

  const showLine = !detail || stack.withLine;
  const pctView = detail && stack.unit === 'pct';

  // Domaine cible de l'axe Y en euros, puis glissement animé vers lui (l'axe en % est fixe).
  const target = useMemo((): [number, number] => {
    if (detail) {
      let min = 0;
      let max = 0;
      for (const r of rows)
        for (const [a, b] of r.eur) {
          min = Math.min(min, a, b);
          max = Math.max(max, a, b);
        }
      if (stack.withLine) for (const d of lineData) max = Math.max(max, d.v);
      return niced(min, max + (max - min || 1) * 0.06);
    }
    const values = lineData.map((d) => d.v);
    if (withContrib) values.push(...lineData.map((d) => d.c!));
    else {
      // La ligne de référence n'élargit l'échelle que si elle reste proche des données.
      const lo = Math.min(...values);
      const hi = Math.max(...values);
      if (ref >= lo - (hi - lo) * 0.5 && ref <= hi + (hi - lo) * 0.5) values.push(ref);
    }
    const min = Math.min(...values);
    const max = Math.max(...values);
    const pad = (max - min || Math.abs(max) || 1) * 0.08;
    return niced(min - pad, max + pad);
  }, [detail, stack, rows, lineData, withContrib, ref]);
  const [y0, y1] = useTween(target) as [number, number];
  const [lineOpacity = 1, contribOpacity = 1, stackOpacity = 0, u = 0] = useTween([
    showLine ? 1 : 0,
    detail ? 0 : 1,
    detail ? 1 : 0,
    pctView ? 1 : 0,
  ]);

  const x = useMemo(() => {
    const dates = lineData.length > 1 ? lineData : rows;
    return scaleTime({
      domain: [dates[0]?.date ?? new Date(), dates[dates.length - 1]?.date ?? new Date()],
      range: [0, innerW],
    });
  }, [lineData, rows, innerW]);
  const y = scaleLinear({ domain: [y0, y1], range: [innerH, 0] });
  const yPct = scaleLinear({ domain: [0, 100], range: [innerH, 0] });
  /** Bord d'une bande à l'écran : mélange des positions en € et en % (u = part du %). */
  const edge = (r: (typeof rows)[number], si: number, end: 0 | 1) =>
    (1 - u) * y(r.eur[si]![end]) + u * yPct(r.pct[si]![end]);
  const ticks = [
    ...(u < 0.99
      ? y.ticks(4).map((t) => ({ key: `e${t}`, at: y(t), unit: 'eur' as StackUnit, t, o: 1 - u }))
      : []),
    ...(u > 0.01
      ? [0, 25, 50, 75, 100].map((t) => ({
          key: `p${t}`,
          at: yPct(t),
          unit: 'pct' as StackUnit,
          t,
          o: u,
        }))
      : []),
  ];
  const xTicks = x.ticks(width < 520 ? 3 : 5);

  if (lineData.length < 2 && rows.length < 2) return null;

  // Survol : sur la pile en Détail, sur la courbe sinon.
  const hoverRows = detail ? rows : lineData;
  const nearest = (px: number) => {
    const date = x.invert(px);
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < hoverRows.length; i++) {
      const d = Math.abs(hoverRows[i]!.date.getTime() - date.getTime());
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  };
  const bandAt = (i: number, py: number): string | null => {
    if (!detail) return null;
    const v = pctView ? yPct.invert(py) : y.invert(py);
    const r = rows[i]!;
    for (let s = 0; s < stack.series.length; s++) {
      const [a, b] = (pctView ? r.pct : r.eur)[s]!;
      if (v >= Math.min(a, b) && v <= Math.max(a, b) && a !== b) return stack.series[s]!.key;
    }
    return null;
  };
  const current = detail ? active : hover;
  const setCurrent = (i: number | null) => (detail ? onActive(i) : setHover(i));
  const onPointer = (e: PointerEvent<SVGRectElement>) => {
    const p = localPoint(e);
    if (!p) return;
    const i = nearest(p.x - margin.left);
    setCurrent(i);
    if (detail) onHighlight(bandAt(i, p.y - margin.top));
  };
  const onClick = (e: PointerEvent<SVGRectElement>) => {
    if (!detail) return;
    const p = localPoint(e);
    if (!p) return;
    const key = bandAt(nearest(p.x - margin.left), p.y - margin.top);
    if (stack.series.find((s) => s.key === key)?.clickable) onSelect(key!);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const cur = current ?? hoverRows.length - 1;
      setCurrent(
        Math.max(0, Math.min(hoverRows.length - 1, cur + (e.key === 'ArrowRight' ? 1 : -1))),
      );
    } else if (e.key === 'Escape') setCurrent(null);
  };

  const first = hoverRows[0]!;
  const lastRow = hoverRows[hoverRows.length - 1]!;
  const spanDays = (lastRow.date.getTime() - first.date.getTime()) / 86_400_000;
  const hourly = !detail && line.granularity === 'heure';
  const xLabel = (d: Date) =>
    hourly
      ? formatHour(d.toISOString())
      : spanDays > 200
        ? width < 520
          ? formatMonthYY(d.toISOString())
          : formatMonthYearShort(d.toISOString())
        : formatDay(d.toISOString().slice(0, 10));

  const money0 = (v: string) => (discreet ? MASK : formatMoney(v, { decimals: 0 }));
  const lastLine = lineData[lineData.length - 1];
  const summary = detail
    ? `${label} : ${stack.series.length} séries, total ${money0(rows[rows.length - 1]!.raw.total)}. Flèches gauche et droite pour parcourir.`
    : `${label} : de ${money0(lineData[0]!.raw.value)} à ${money0(lastLine!.raw.value)}. Flèches gauche et droite pour parcourir.`;

  const at = current !== null ? hoverRows[current] : undefined;
  const atLine = !detail && at ? lineData[current!] : undefined;
  const atRow = detail && at ? rows[current!] : undefined;
  const hoveredClickable = detail && stack.series.find((s) => s.key === highlight)?.clickable;
  const tipH = atLine?.c != null ? 62 : 46;

  return (
    <svg
      width={width}
      height={height}
      role="img"
      aria-label={summary}
      tabIndex={0}
      onKeyDown={onKey}
      onBlur={() => setCurrent(null)}
      className="block overflow-visible outline-none focus-visible:outline-none"
    >
      <defs>
        <clipPath id={`reveal-${gid}`}>
          <rect x={-1} y={0} width={innerW + 2} height={innerH} />
        </clipPath>
      </defs>
      <LinearGradient
        id={`area-${gid}`}
        from="var(--chart-line)"
        to="var(--chart-line)"
        fromOpacity={0.09}
        toOpacity={0}
      />
      <g transform={`translate(${margin.left},${margin.top})`}>
        {ticks.map((k) => (
          <g key={k.key} opacity={k.o}>
            <line
              x1={0}
              x2={innerW}
              y1={k.at}
              y2={k.at}
              stroke="var(--chart-grid)"
              strokeWidth={1}
            />
            {!inset && (
              <text
                x={innerW + 10}
                y={k.at}
                dy="0.32em"
                className="num fill-[var(--text-3)] text-xs"
              >
                {discreet && k.unit === 'eur' ? '••' : compact(k.t, k.unit)}
              </text>
            )}
          </g>
        ))}

        {/* Aires empilées (Détail), limitées à la zone de tracé. */}
        {shownStack && stackOpacity > 0.01 && (
          <g clipPath={`url(#reveal-${gid})`} opacity={stackOpacity}>
            {/* Même tracé que la courbe : de gauche à droite, mêmes durée et courbe d'accélération. */}
            <g key={shownStack.key} className="draw-reveal">
              {shownStack.series.map((s, si) => {
                const dim = detail && highlight !== null && highlight !== s.key;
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
                      y0={(r) => edge(r, si, 0)}
                      y1={(r) => edge(r, si, 1)}
                      curve={curveMonotoneX}
                      style={{ fill: s.fill }}
                    />
                    <LinePath
                      data={rows}
                      x={(r) => x(r.date)}
                      y={(r) => edge(r, si, 1)}
                      curve={curveMonotoneX}
                      stroke="var(--surface)"
                      strokeOpacity={0.9}
                      strokeWidth={1}
                    />
                  </g>
                );
              })}
            </g>
          </g>
        )}

        {!withContrib && !detail && ref >= y0 && ref <= y1 && (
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

        {/* Courbe du patrimoine : tracée à l'entrée, elle reste en place entre Total et Détail. */}
        {lineOpacity > 0.01 && (
          <g key={lineKey} opacity={lineOpacity}>
            {contribOpacity > 0.01 && (
              <AreaClosed
                data={lineData}
                x={(d) => x(d.date)}
                y={(d) => y(d.v)}
                yScale={y}
                fill={`url(#area-${gid})`}
                curve={curveMonotoneX}
                opacity={contribOpacity}
                className="fade-in"
              />
            )}
            {withContrib && contribOpacity > 0.01 && (
              <LinePath
                data={lineData}
                x={(d) => x(d.date)}
                y={(d) => y(d.c!)}
                stroke="var(--text-3)"
                strokeOpacity={0.55 * contribOpacity}
                strokeWidth={1.25}
                curve={curveMonotoneX}
                strokeLinejoin="round"
                pathLength={1}
                className="draw-line"
              />
            )}
            <LinePath
              data={lineData}
              x={(d) => x(d.date)}
              y={(d) => (1 - u) * y(d.v) + u * yPct(100)}
              stroke="var(--chart-line)"
              strokeWidth={1.75}
              curve={curveMonotoneX}
              strokeLinejoin="round"
              pathLength={1}
              className="draw-line"
            />
          </g>
        )}

        {xTicks.map((t) => (
          <text
            key={t.getTime()}
            x={inset ? Math.min(Math.max(x(t), 12), innerW - 12) : x(t)}
            y={innerH + 20}
            textAnchor={x(t) < 32 ? 'start' : x(t) > innerW - 32 ? 'end' : 'middle'}
            className="num fill-[var(--text-3)] text-xs"
          >
            {xLabel(t)}
          </text>
        ))}
        {/* Graduations en surimpression (mobile) : petite étiquette sur fond de carte, lisible
            sur la courbe comme sur les aires. */}
        {inset &&
          ticks.map((k) => {
            const text = discreet && k.unit === 'eur' ? '••' : compact(k.t, k.unit);
            const w = text.length * 6.6 + 8;
            return (
              <g
                key={k.key}
                pointerEvents="none"
                opacity={k.o}
                transform={`translate(${innerW - 8 - w},${k.at - 17})`}
              >
                <rect width={w} height={15} rx={4} fill="var(--surface)" opacity={0.85} />
                <text
                  x={w / 2}
                  y={11}
                  textAnchor="middle"
                  className="num fill-[var(--text-3)] text-xs"
                >
                  {text}
                </text>
              </g>
            );
          })}
        {at && (
          <g pointerEvents="none">
            <line
              x1={x(at.date)}
              x2={x(at.date)}
              y1={0}
              y2={innerH}
              stroke="var(--text-3)"
              strokeWidth={1}
            />
            {atLine && (
              <circle
                cx={x(atLine.date)}
                cy={y(atLine.v)}
                r={4}
                fill="var(--surface)"
                stroke="var(--chart-line)"
                strokeWidth={1.75}
              />
            )}
          </g>
        )}
        <rect
          width={innerW}
          height={innerH}
          fill="transparent"
          onPointerMove={onPointer}
          onPointerDown={onPointer}
          onClick={onClick}
          onPointerLeave={() => {
            setCurrent(null);
            if (detail) onHighlight(null);
          }}
          style={{
            touchAction: 'pan-y',
            cursor: hoveredClickable ? 'pointer' : detail ? 'crosshair' : undefined,
          }}
        />
      </g>
      {at && (
        <foreignObject
          x={Math.min(Math.max(x(at.date) + margin.left - 80, 0), width - 160)}
          y={0}
          width={160}
          height={tipH}
          pointerEvents="none"
        >
          <div className="rounded-md border border-line bg-surface/95 px-2 py-1 text-center shadow-pop">
            <div className="num text-sm font-semibold">
              {money0(atRow ? atRow.raw.total : atLine!.raw.value)}
            </div>
            {atLine?.c != null && (
              <div className="num text-xs text-ink-3">
                sans rendement {money0(atLine.raw.contributed!)}
              </div>
            )}
            <div className="text-xs text-ink-3">
              {hourly ? formatHour(at.raw.t) : formatFullDay(at.raw.t)}
            </div>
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
