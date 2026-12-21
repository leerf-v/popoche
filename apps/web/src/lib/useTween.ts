import { useEffect, useRef, useState } from 'react';

/**
 * Mouvements du graphe calqués sur les jetons CSS (`--duration-slow`, `--ease`) : une seule
 * définition pour le tracé des courbes, des aires et le glissement des axes.
 * `--duration-slow` vaut 0 quand l'utilisateur réduit les animations.
 */
function motion(): { ms: number; ease: (t: number) => number } {
  if (typeof document === 'undefined') return { ms: 0, ease: (t) => t };
  const css = getComputedStyle(document.documentElement);
  const ms = parseFloat(css.getPropertyValue('--duration-slow')) || 0;
  const m = /cubic-bezier\(([^)]+)\)/.exec(css.getPropertyValue('--ease'));
  const [x1, y1, x2, y2] = m ? m[1]!.split(',').map(Number) : [0.25, 0.1, 0.25, 1];
  return { ms, ease: bezier(x1!, y1!, x2!, y2!) };
}

/** Courbe de Bézier cubique (comme CSS) : t → progression. */
function bezier(x1: number, y1: number, x2: number, y2: number) {
  const at = (a: number, b: number, t: number) =>
    3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  return (x: number) => {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (at(x1, x2, mid) < x) lo = mid;
      else hi = mid;
    }
    return at(y1, y2, (lo + hi) / 2);
  };
}

/** Interpole des nombres vers leur cible (échelles, opacités), au rythme du tracé des courbes. */
export function useTween(target: number[]): number[] {
  const [value, setValue] = useState(target);
  const current = useRef(target);
  const key = target.join('|');
  useEffect(() => {
    const from = current.current;
    const { ms, ease } = motion();
    if (ms <= 0 || from.length !== target.length) {
      current.current = target;
      setValue(target);
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / ms);
      const e = ease(k);
      const next = target.map((t, i) => from[i]! + (t - from[i]!) * e);
      current.current = next;
      setValue(next);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return value;
}
