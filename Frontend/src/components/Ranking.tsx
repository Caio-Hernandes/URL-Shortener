import type { ReactNode } from 'react';
import { formatNumber } from '../utils/format';

type Item = { key: string; label: ReactNode; detail?: string; value: number };
type Props = { title: string; items: Item[]; empty: string };

/** Lista já ordenada; a barra compara cada item com o primeiro. */
export function Ranking({ title, items, empty }: Props) {
  const max = items[0]?.value ?? 0;
  return (
    <section>
      <h2>{title}</h2>
      {items.length === 0 && <p>{empty}</p>}
      <ol className="ranking">
        {items.map(({ key, label, detail, value }) => (
          <li key={key}>
            <span className="label">{label}</span>
            <span className="value">{formatNumber(value)}</span>
            {detail && (
              <span className="detail" title={detail}>
                {detail}
              </span>
            )}
            <span className="bar" style={{ width: `${(value / max) * 100}%` }} aria-hidden="true" />
          </li>
        ))}
      </ol>
    </section>
  );
}
