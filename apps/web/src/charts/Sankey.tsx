import {
  sankey as d3Sankey,
  sankeyLinkHorizontal,
  type SankeyLink,
  type SankeyNode,
} from 'd3-sankey';
import { useMemo, useState } from 'react';
import type { CashflowT } from '@popoche/core';
import { MASK, formatMoney, toNumber } from '../lib/format';
import { usePrefs } from '../lib/prefs';
import { useWidth } from '../lib/useWidth';

type ApiNode = CashflowT['sankey']['nodes'][number];
type N = Omit<ApiNode, 'value'> & { amount: string };
type L = { source: string; target: string; value: number; amount: string };
type LaidNode = SankeyNode<N, L>;
type LaidLink = SankeyLink<N, L>;

/**
 * Sankey du mois : sources → « Revenus du mois » → destinations.
 * Montants écrits sur les nœuds ; liens survolables. Sur mobile : défilement horizontal maîtrisé (largeur minimale).
 */
export function Sankey({ data, monthKey }: { data: CashflowT['sankey']; monthKey: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const targets = data.nodes.filter((n) => n.side === 'target').length;
  // Mobile : version compacte sans défilement (libellés sur deux lignes, plus d'espace vertical).
  const compact = width > 0 && width < 560;
  const height = compact
    ? Math.max(420, 84 + targets * 58)
    : Math.max(340, Math.min(680, 84 + targets * 34));
  return (
    <div ref={ref} style={{ height }} className="w-full">
      {width > 0 && (
        <Inner data={data} width={width} height={height} monthKey={monthKey} compact={compact} />
      )}
    </div>
  );
}

/** Découpe un libellé en lignes courtes (mode compact). */
function wrap(label: string, max: number): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const w of label.split(' ')) {
    if (cur && (cur + ' ' + w).length > max) {
      lines.push(cur);
      cur = w;
    } else cur = cur ? `${cur} ${w}` : w;
  }
  if (cur) lines.push(cur);
  return lines;
}

function Inner({
  data,
  width,
  height,
  monthKey,
  compact,
}: {
  data: CashflowT['sankey'];
  width: number;
  height: number;
  monthKey: string;
  compact: boolean;
}) {
  const { discreet } = usePrefs();
  const [hover, setHover] = useState<string | null>(null);
  const leftW = compact ? 106 : Math.min(190, width * 0.22);
  const rightW = compact ? 120 : Math.min(280, width * 0.3);

  const graph = useMemo(() => {
    const layout = d3Sankey<N, L>()
      .nodeId((n) => n.id)
      .nodeWidth(10)
      .nodePadding(compact ? 40 : 14)
      .nodeSort(null)
      .extent([
        [leftW, 44],
        [width - rightW, height - 8],
      ]);
    return layout({
      nodes: data.nodes.map(({ value, ...n }) => ({ ...n, amount: value })),
      links: data.links.map((l) => ({
        source: l.source,
        target: l.target,
        value: toNumber(l.value),
        amount: l.value,
      })),
    });
  }, [data, width, height, leftW, rightW, compact]);

  const color = (n: LaidNode | string | number) =>
    typeof n === 'object' ? n.color : 'var(--text-3)';
  const linkId = (l: LaidLink) => `${(l.source as LaidNode).id}→${(l.target as LaidNode).id}`;
  const path = sankeyLinkHorizontal<N, L>();

  return (
    <svg
      width={width}
      height={height}
      role="img"
      aria-label="Sankey des flux : d’où vient l’argent et où il va"
      className="block"
    >
      <g key={monthKey} className="fade-in">
        {graph.links.map((l) => {
          const id = linkId(l);
          const src = l.source as LaidNode;
          const tgt = l.target as LaidNode;
          const tint = src.side === 'source' ? color(src) : color(tgt);
          const active = hover === null || hover === id || hover === src.id || hover === tgt.id;
          return (
            <path
              key={id}
              d={path(l) ?? ''}
              fill="none"
              stroke={tint}
              strokeOpacity={active ? (hover ? 0.5 : 0.26) : 0.08}
              strokeWidth={Math.max(1, l.width ?? 1)}
              onPointerEnter={() => setHover(id)}
              onPointerLeave={() => setHover(null)}
              style={{ transition: 'stroke-opacity var(--duration-fast) var(--ease)' }}
            >
              <title>{`${src.label} → ${tgt.label} : ${discreet ? MASK : formatMoney(l.amount, { decimals: 0 })}`}</title>
            </path>
          );
        })}
        {graph.nodes.map((n) => {
          const x0 = n.x0 ?? 0;
          const x1 = n.x1 ?? 0;
          const y0 = n.y0 ?? 0;
          const y1 = n.y1 ?? 0;
          const left = n.side === 'source';
          const center = n.side === 'center';
          const tx = left ? x0 - 8 : x1 + 8;
          const anchor = left ? 'end' : 'start';
          const midY = (y0 + y1) / 2;
          return (
            <g
              key={n.id}
              onPointerEnter={() => setHover(n.id)}
              onPointerLeave={() => setHover(null)}
            >
              <rect
                x={x0}
                y={y0}
                width={x1 - x0}
                height={Math.max(1, y1 - y0)}
                rx={2}
                fill={center ? 'var(--text-2)' : n.color}
              />
              {center ? (
                <g>
                  <text
                    x={(x0 + x1) / 2}
                    y={y0 - 24}
                    textAnchor="middle"
                    className="fill-[var(--text-2)] text-xs"
                  >
                    {n.label}
                  </text>
                  <text
                    x={(x0 + x1) / 2}
                    y={y0 - 8}
                    textAnchor="middle"
                    className="num fill-[var(--text)] text-sm font-semibold"
                  >
                    {discreet ? MASK : formatMoney(n.amount, { decimals: 0 })}
                  </text>
                </g>
              ) : compact ? (
                <text x={tx} y={midY} textAnchor={anchor} className="text-xs">
                  {(() => {
                    const lines = wrap(n.label, left ? 12 : 17);
                    const first = -((lines.length + 1) * 14) / 2 + 11;
                    return [
                      ...lines.map((line, i) => (
                        <tspan
                          key={i}
                          x={tx}
                          dy={i === 0 ? first : 14}
                          className="fill-[var(--text-2)]"
                        >
                          {line}
                        </tspan>
                      )),
                      <tspan
                        key="v"
                        x={tx}
                        dy={14}
                        className="num fill-[var(--text)] font-semibold"
                      >
                        {discreet ? MASK : formatMoney(n.amount, { decimals: 0 })}
                      </tspan>,
                    ];
                  })()}
                </text>
              ) : (
                <text x={tx} y={midY} dy="0.32em" textAnchor={anchor} className="text-xs">
                  <tspan className="fill-[var(--text-2)]">{n.label}</tspan>
                  <tspan dx={6} className="num fill-[var(--text)] font-semibold">
                    {discreet ? MASK : formatMoney(n.amount, { decimals: 0 })}
                  </tspan>
                </text>
              )}
            </g>
          );
        })}
      </g>
    </svg>
  );
}
