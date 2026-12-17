import { scaleLinear } from '@visx/scale';
import { LinePath } from '@visx/shape';
import { curveStepAfter } from '@visx/curve';
import { toNumber } from '../lib/format';

/** Mini-courbe de l'historique d'un montant (prix d'un abonnement). */
export function Sparkline({
  values,
  width = 72,
  height = 22,
  label,
}: {
  values: string[];
  width?: number;
  height?: number;
  label: string;
}) {
  if (values.length < 2)
    return <span aria-hidden className="inline-block" style={{ width, height }} />;
  const nums = values.map(toNumber);
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const x = scaleLinear({ domain: [0, nums.length - 1], range: [1, width - 1] });
  const y = scaleLinear({
    domain: [min === max ? min - 1 : min, max === min ? max + 1 : max],
    range: [height - 3, 3],
  });
  const rising = nums[nums.length - 1]! > nums[0]!;
  return (
    <svg width={width} height={height} role="img" aria-label={label} className="block">
      <LinePath
        data={nums}
        x={(_, i) => x(i)}
        y={(d) => y(d)}
        stroke={rising ? 'var(--loss)' : 'var(--text-3)'}
        strokeWidth={1.5}
        curve={curveStepAfter}
      />
      <circle
        cx={x(nums.length - 1)}
        cy={y(nums[nums.length - 1]!)}
        r={2}
        fill={rising ? 'var(--loss)' : 'var(--text-3)'}
      />
    </svg>
  );
}
