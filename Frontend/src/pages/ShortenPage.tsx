import { useState } from 'react';
import type { FormEvent, MouseEvent } from 'react';
import { api, messageOf } from '../utils/api';
import { LoginDialog } from '../components/LoginDialog';
import { Logo } from '../components/Logo';
import { ThemeToggle } from '../components/ThemeToggle';

// "site.com/pagina" vira "https://site.com/pagina".
const withScheme = (url: string) => (/^[a-z][a-z\d+.-]*:\/\//i.test(url) ? url : `https://${url}`);

export function ShortenPage({ loginOpen = false }) {
  const [showLogin, setShowLogin] = useState(loginOpen);
  const [url, setUrl] = useState('');
  const [shortUrl, setShortUrl] = useState('');
  const [copy, setCopy] = useState<'idle' | 'done' | 'failed'>('idle');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSending(true);
    setError('');
    setShortUrl('');
    setCopy('idle');
    try {
      const link = await api<{ shortUrl: string }>('POST', '/api/urls', {
        url: withScheme(url.trim()),
      });
      setShortUrl(link.shortUrl);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSending(false);
    }
  }

  async function copyLink() {
    try {
      // O navegador só libera a cópia em HTTPS ou localhost, e o usuário pode negar.
      await navigator.clipboard.writeText(shortUrl);
      setCopy('done');
    } catch {
      setCopy('failed');
    }
  }

  async function openAdmin(event: MouseEvent) {
    event.preventDefault();
    try {
      await api('GET', '/api/admin/session');
      location.assign('/admin'); // já entrou antes: vai direto
    } catch {
      setShowLogin(true);
    }
  }

  function closeLogin() {
    setShowLogin(false);
    history.replaceState(null, '', '/'); // o popup também abre por /admin
  }

  const { host, pathname } = new URL(shortUrl || location.href);

  return (
    <>
      <main className="shorten">
        <header className="top">
          <Logo />
          <ThemeToggle />
        </header>
        <h1>
          <span className="wide">Link longo</span> <span className="narrow">fica curto.</span>
        </h1>
        <form className="entry" onSubmit={submit}>
          <label htmlFor="url">Cole o link longo</label>
          <div className="field">
            <input
              id="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="exemplo.com/pagina"
              inputMode="url"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={error !== ''}
              aria-describedby={error ? 'url-error' : undefined}
              required
            />
            <button disabled={sending}>{sending ? 'Encurtando' : 'Encurtar'}</button>
          </div>
          {error && (
            <p id="url-error" className="error" role="alert">
              {error}
            </p>
          )}
        </form>
        <div className="output" role="status">
          {shortUrl && (
            <div className="result">
              {/* Se não couber em uma linha, quebra antes do código, nunca no meio dele. */}
              <a href={shortUrl}>
                {host}
                <wbr />
                {pathname}
              </a>
              <button type="button" onClick={copyLink}>
                {copy === 'done' ? 'Copiado' : 'Copiar'}
              </button>
            </div>
          )}
          {copy === 'failed' && <p className="hint">Não deu para copiar. Selecione o link e copie.</p>}
        </div>
        <footer>
          <a href="/admin" onClick={openAdmin}>
            Admin
          </a>
        </footer>
      </main>
      {showLogin && <LoginDialog onClose={closeLogin} />}
    </>
  );
}
