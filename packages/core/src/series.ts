import { isoWeekday, type IsoDate } from './dates';

/**
 * Échantillonnage au-delà d'un an (D31) : un point par semaine (dimanche, ou dernier jour disponible),
 * le dernier point de la série étant toujours conservé.
 */
export function sampleWeekly<T extends { t: IsoDate }>(points: T[]): T[] {
  if (points.length <= 400) return points;
  const out = points.filter((p, i) => isoWeekday(p.t) === 7 || i === 0);
  const last = points[points.length - 1]!;
  if (out[out.length - 1] !== last) out.push(last);
  return out;
}
