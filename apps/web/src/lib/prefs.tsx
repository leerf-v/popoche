import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export type ThemePref = 'system' | 'light' | 'dark';

interface Prefs {
  discreet: boolean;
  toggleDiscreet: () => void;
  theme: ThemePref;
  setTheme: (t: ThemePref) => void;
}

const PrefsContext = createContext<Prefs | null>(null);

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* stockage indisponible : préférence non mémorisée */
  }
}

function applyTheme(t: ThemePref) {
  const dark =
    t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [discreet, setDiscreet] = useState(() => read('popoche.discreet') === '1');
  const [theme, setThemeState] = useState<ThemePref>(
    () => (read('popoche.theme') as ThemePref | null) ?? 'system',
  );

  const toggleDiscreet = useCallback(() => {
    setDiscreet((d) => {
      write('popoche.discreet', d ? '0' : '1');
      return !d;
    });
  }, []);

  const setTheme = useCallback((t: ThemePref) => {
    write('popoche.theme', t);
    setThemeState(t);
  }, []);

  useEffect(() => {
    applyTheme(theme);
    if (theme !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme('system');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [theme]);

  // Raccourci clavier « D » : mode discret (hors champs de saisie).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === 'INPUT' ||
          t.tagName === 'TEXTAREA' ||
          t.tagName === 'SELECT' ||
          t.isContentEditable)
      )
        return;
      if (e.key.toLowerCase() === 'd' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        toggleDiscreet();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleDiscreet]);

  const value = useMemo(
    () => ({ discreet, toggleDiscreet, theme, setTheme }),
    [discreet, toggleDiscreet, theme, setTheme],
  );
  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}

export function usePrefs(): Prefs {
  const ctx = useContext(PrefsContext);
  if (!ctx) throw new Error('PrefsProvider manquant');
  return ctx;
}
