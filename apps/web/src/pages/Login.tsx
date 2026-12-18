import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { Wordmark } from '../components/shell';
import { api } from '../lib/api';

export function LoginPage() {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const navigate = useNavigate();
  const qc = useQueryClient();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      await api.login(password);
      // Le cache contient encore « non connecté » (lu avant la connexion) : sans cette mise à jour,
      // le garde de l'accueil le lirait et renverrait aussitôt ici.
      qc.setQueryData(['session'], { authenticated: true });
      await qc.invalidateQueries();
      void navigate({ to: '/', search: { range: '1A' } });
    } catch {
      setError('Mot de passe incorrect.');
    } finally {
      setPending(false);
    }
  };

  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <form onSubmit={submit} className="w-full max-w-80 fade-in">
        <Wordmark className="mb-10 text-xl" />
        <label htmlFor="password" className="mb-2 block text-sm text-ink-2">
          Mot de passe
        </label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-base outline-none focus:border-accent-line"
        />
        {error && (
          <p role="alert" className="mt-2 text-sm text-loss">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={pending || !password}
          className="mt-4 h-10 w-full rounded-md bg-ink text-sm font-medium text-bg transition-opacity duration-150 disabled:opacity-40"
        >
          {pending ? 'Connexion…' : 'Entrer'}
        </button>
      </form>
    </main>
  );
}
