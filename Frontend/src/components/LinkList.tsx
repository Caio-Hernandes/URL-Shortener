import { useEffect, useState } from 'react';
import { api } from '../utils/api';
import { formatDate, formatNumber } from '../utils/format';

type Link = {
  code: string;
  originalUrl: string;
  shortUrl: string;
  createdAt: string;
  accesses: number;
};
type Page = { items: Link[]; nextCursor: string | null };

type Props = { refresh: number; onError: (err: unknown) => void };

/** Todos os links, do mais novo para o mais antigo. Não depende do período escolhido. */
export function LinkList({ refresh, onError }: Props) {
  const [page, setPage] = useState<Page | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let current = true;
    api<Page>('GET', '/api/urls')
      .then((first) => current && setPage(first))
      .catch((err) => current && onError(err));
    return () => {
      current = false;
    };
  }, [refresh]);

  async function loadMore(cursor: string) {
    setLoading(true);
    try {
      const next = await api<Page>('GET', `/api/urls?cursor=${cursor}`);
      // Se a lista foi atualizada enquanto isso, esta página não continua mais a que está na tela.
      setPage((shown) =>
        shown?.nextCursor === cursor ? { ...next, items: [...shown.items, ...next.items] } : shown,
      );
    } catch (err) {
      onError(err);
    } finally {
      setLoading(false);
    }
  }

  if (!page) return null;
  const { items, nextCursor } = page;
  return (
    <section className="links-list">
      <h2>Todos os links</h2>
      {items.length === 0 ? (
        <p>Nenhum link criado ainda.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Link</th>
              <th className="created">Criado em</th>
              <th className="number">Acessos no total</th>
            </tr>
          </thead>
          <tbody>
            {items.map((link) => (
              <tr key={link.code}>
                <td>
                  <a href={link.shortUrl}>/{link.code}</a>
                  <span className="detail" title={link.originalUrl}>
                    {link.originalUrl}
                  </span>
                </td>
                <td className="created">{formatDate(link.createdAt)}</td>
                <td className="number">{formatNumber(link.accesses)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {nextCursor && (
        <button onClick={() => loadMore(nextCursor)} disabled={loading}>
          Carregar mais
        </button>
      )}
    </section>
  );
}
