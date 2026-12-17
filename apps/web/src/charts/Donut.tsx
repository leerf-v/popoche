import { Group } from '@visx/group';
import { Pie } from '@visx/shape';
import { MASK, formatMoney, formatPct, toNumber } from '../lib/format';
import { usePrefs } from '../lib/prefs';

export interface DonutItem {
  key: string;
  name: string;
  color: string;
  value: { amount: string };
  pct: string;
}

/**
 * Donut de répartition. Le centre affiche le total ou l'élément survolé.
 * Les parts « Autres (n) » (regroupées par l'API) ne sont pas cliquables.
 */
export function Donut({
  items,
  total,
  totalLabel,
  size,
  onSelect,
  highlight,
  onHighlight,
  animateKey,
}: {
  items: DonutItem[];
  total: string;
  totalLabel: string;
  size: number;
  onSelect?: (key: string) => void;
  highlight: string | null;
  onHighlight: (key: string | null) => void;
  animateKey: string;
}) {
  const { discreet } = usePrefs();
  const radius = size / 2;
  const thickness = Math.max(14, Math.round(size * 0.11));
  const hovered = items.find((i) => i.key === highlight);
  const clickable = (key: string) => !!onSelect && key !== 'autres';

  return (
    <svg
      width={size}
      height={size}
      role="img"
      aria-label={`Répartition : ${items.map((i) => `${i.name} ${formatPct(i.pct, { signed: false })}`).join(', ')}`}
      className="block"
    >
      <Group top={radius} left={radius}>
        <g key={animateKey} className="fade-in">
          <Pie
            data={items}
            pieValue={(d) => Math.max(toNumber(d.value.amount), 0)}
            outerRadius={radius - 2}
            innerRadius={radius - 2 - thickness}
            padAngle={items.length > 1 ? 0.012 : 0}
            cornerRadius={2}
            pieSortValues={null}
          >
            {(pie) =>
              pie.arcs.map((arc) => {
                const dim = highlight !== null && highlight !== arc.data.key;
                return (
                  <path
                    key={arc.data.key}
                    d={pie.path(arc) ?? ''}
                    fill={arc.data.color}
                    opacity={dim ? 0.32 : 1}
                    style={{
                      transition: 'opacity var(--duration-fast) var(--ease)',
                      cursor: clickable(arc.data.key) ? 'pointer' : 'default',
                    }}
                    onPointerEnter={() => onHighlight(arc.data.key)}
                    onPointerLeave={() => onHighlight(null)}
                    onClick={() => clickable(arc.data.key) && onSelect?.(arc.data.key)}
                  />
                );
              })
            }
          </Pie>
        </g>
        <text textAnchor="middle" y={-10} className="fill-[var(--text-3)] text-xs">
          {hovered ? hovered.name : totalLabel}
        </text>
        <text textAnchor="middle" y={16} className="num fill-[var(--text)] text-lg font-semibold">
          {discreet ? MASK : formatMoney(hovered ? hovered.value.amount : total, { decimals: 0 })}
        </text>
        {hovered && (
          <text textAnchor="middle" y={36} className="num fill-[var(--text-2)] text-xs">
            {formatPct(hovered.pct, { signed: false })}
          </text>
        )}
      </Group>
    </svg>
  );
}
