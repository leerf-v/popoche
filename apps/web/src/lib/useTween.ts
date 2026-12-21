import { useEffect, useRef, useState } from 'react';

const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
const reduced = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Interpole des nombres vers leur cible (animation d'affichage : échelles, opacités).
 * Aucun mouvement si l'utilisateur réduit les animations.
 */
export function useTween(target: number[], ms: number): number[] {
  const [value, setValue] = useState(target);
  const current = useRef(target);
  const key = target.join('|');
  useEffect(() => {
    const from = current.current;
    if (reduced() || from.length !== target.length) {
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
  }, [key, ms]);
  return value;
}

/** Progression 0 → 1 rejouée à chaque nouvelle clé (null : reste à 1). */
export function useProgress(key: string | null, ms: number, delay = 0): number {
  const [p, setP] = useState(key === null ? 1 : 0);
  useEffect(() => {
    if (key === null || reduced()) {
      setP(1);
      return;
    }
    setP(0);
    const t0 = performance.now() + delay;
    let raf = 0;
    const step = (now: number) => {
      const k = Math.max(0, Math.min(1, (now - t0) / ms));
      setP(ease(k));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [key, ms, delay]);
  return p;
}
