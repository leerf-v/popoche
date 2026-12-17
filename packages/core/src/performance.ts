import { ONE, ZERO, sum, type Dec } from './decimal';

/** Point quotidien agrégé : valeur de fin de journée et flux nets du jour, en EUR. */
export interface FlowPoint {
  value: Dec;
  flow: Dec;
}

export interface PeriodPerformance {
  startValue: Dec;
  endValue: Dec;
  netFlows: Dec;
  /** Variation (€) = fin − début − flux nets. */
  variation: Dec;
  /** TWR chaîné jour par jour ; null si aucune base de calcul (ex. rien de détenu). */
  twr: Dec | null;
}

/**
 * Rendement d'un jour, convention « flux en début de journée » : r = V / (V_veille + F) − 1.
 * Cas limite (D23) : sortie totale (V = 0) ou dénominateur ≤ 0 → convention fin de journée
 * r = (V − F) / V_veille − 1 ; r = 0 si V_veille ≤ 0.
 */
export function dailyReturn(prev: Dec, value: Dec, flow: Dec): Dec | null {
  const denom = prev.plus(flow);
  if ((value.isZero() && !prev.isZero()) || denom.lte(0)) {
    if (prev.gt(0)) return value.minus(flow).div(prev).minus(ONE);
    return null;
  }
  return value.div(denom).minus(ONE);
}

/**
 * Performance sur la période ]début, fin] : `startValue` est la clôture du jour de début,
 * `points` les jours suivants dans l'ordre (un point par jour, valeur 0 incluse).
 */
export function periodPerformance(startValue: Dec, points: FlowPoint[]): PeriodPerformance {
  let prev = startValue;
  let growth = ONE;
  let defined = false;
  for (const p of points) {
    const r = dailyReturn(prev, p.value, p.flow);
    if (r !== null) {
      growth = growth.times(ONE.plus(r));
      defined = true;
    }
    prev = p.value;
  }
  const endValue = points.length > 0 ? points[points.length - 1]!.value : startValue;
  const netFlows = sum(points.map((p) => p.flow));
  return {
    startValue,
    endValue,
    netFlows,
    variation: endValue.minus(startValue).minus(netFlows),
    twr: defined ? growth.minus(ONE) : null,
  };
}

/** +/− value latente : valeur − base de coût ; % rapporté à la base de coût. */
export function unrealizedGain(value: Dec, cost: Dec): { gain: Dec; ratio: Dec | null } {
  const gain = value.minus(cost);
  return { gain, ratio: cost.gt(ZERO) ? gain.div(cost) : null };
}
