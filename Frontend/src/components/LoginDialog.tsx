import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { api, messageOf } from '../utils/api';

/** Popup de senha. O <dialog> nativo já prende o foco, fecha com Esc e devolve o foco ao sair. */
export function LoginDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!dialog.current!.open) dialog.current!.showModal();
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSending(true);
    setError('');
    try {
      await api('POST', '/api/admin/session', { key });
      location.assign('/admin');
    } catch (err) {
      setError(messageOf(err));
      setSending(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="login"
      aria-labelledby="login-title"
      onClose={onClose}
      // O conteúdo cobre o popup inteiro, então um toque no próprio <dialog> foi no fundo escuro.
      onPointerDown={(e) => e.target === e.currentTarget && e.currentTarget.close()}
    >
      <form className="entry" onSubmit={submit}>
        <h2 id="login-title">Admin</h2>
        <label htmlFor="key">Senha</label>
        <div className="field">
          <input
            id="key"
            type="password"
            autoComplete="current-password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            aria-invalid={error !== ''}
            aria-describedby={error ? 'key-error' : undefined}
            required
          />
          <button disabled={sending}>{sending ? 'Entrando' : 'Entrar'}</button>
        </div>
        {error && (
          <p id="key-error" className="error" role="alert">
            {error}
          </p>
        )}
      </form>
      <button className="close" aria-label="Fechar" onClick={() => dialog.current!.close()}>
        ×
      </button>
    </dialog>
  );
}
