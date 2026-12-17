/** Dates calendaires `YYYY-MM-DD` (fuseau Europe/Paris pour « aujourd'hui »). */
export const TZ = 'Europe/Paris';
export type IsoDate = string;

const dayFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Date calendaire à Paris d'un instant. */
export function parisDate(instant: Date): IsoDate {
  return dayFmt.format(instant);
}

export function todayParis(now: Date = new Date()): IsoDate {
  return parisDate(now);
}

function toUtc(d: IsoDate): Date {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, day));
}

function fromUtc(d: Date): IsoDate {
  return d.toISOString().slice(0, 10);
}

export function addDays(d: IsoDate, n: number): IsoDate {
  const x = toUtc(d);
  x.setUTCDate(x.getUTCDate() + n);
  return fromUtc(x);
}

/** Ajoute n mois en bornant au dernier jour du mois (31/03 − 1 mois = 28/02). */
export function addMonths(d: IsoDate, n: number): IsoDate {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number];
  const target = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(day, last));
  return fromUtc(target);
}

export function diffDays(a: IsoDate, b: IsoDate): number {
  return Math.round((toUtc(b).getTime() - toUtc(a).getTime()) / 86_400_000);
}

export function* eachDay(from: IsoDate, to: IsoDate): Generator<IsoDate> {
  for (let d = from; d <= to; d = addDays(d, 1)) yield d;
}

export function monthOf(d: IsoDate): string {
  return d.slice(0, 7);
}

export function monthBounds(month: string): { from: IsoDate; to: IsoDate } {
  const from = `${month}-01`;
  return { from, to: addDays(addMonths(from, 1), -1) };
}

export function addMonthsToMonth(month: string, n: number): string {
  return addMonths(`${month}-01`, n).slice(0, 7);
}

/** Jour ISO de la semaine (1 = lundi … 7 = dimanche). */
export function isoWeekday(d: IsoDate): number {
  const w = toUtc(d).getUTCDay();
  return w === 0 ? 7 : w;
}

export const isIsoDate = (s: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) && fromUtc(toUtc(s)) === s;

/** Instant UTC de minuit (heure de Paris) d'une date calendaire. */
export function parisMidnight(d: IsoDate): Date {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number];
  for (const offsetHours of [1, 2, 0]) {
    const t = new Date(Date.UTC(y, m - 1, day) - offsetHours * 3_600_000);
    if (parisDate(t) === d && parisDate(new Date(t.getTime() - 1)) !== d) return t;
  }
  return new Date(Date.UTC(y, m - 1, day));
}
