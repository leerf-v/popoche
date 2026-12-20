import { addDays, addMonths, type IsoDate } from './dates';

export const RANGES = ['1J', '7J', '1M', '3M', '6M', 'YTD', '1A', 'TOUT'] as const;
export type Range = (typeof RANGES)[number];

/**
 * Jour de référence du début de période : la valeur de départ est la clôture de ce jour,
 * la période couvre ]start, today]. TOUT : la date de début d'analyse si elle est réglée, sinon
 * `null` (départ à zéro, avant tout mouvement).
 */
export function rangeStart(
  range: Range,
  today: IsoDate,
  analysisStart: IsoDate | null = null,
): IsoDate | null {
  switch (range) {
    case '1J':
      return addDays(today, -1);
    case '7J':
      return addDays(today, -7);
    case '1M':
      return addMonths(today, -1);
    case '3M':
      return addMonths(today, -3);
    case '6M':
      return addMonths(today, -6);
    case 'YTD':
      return `${Number(today.slice(0, 4)) - 1}-12-31`;
    case '1A':
      return addMonths(today, -12);
    case 'TOUT':
      return analysisStart !== null && analysisStart < today ? analysisStart : null;
  }
}
