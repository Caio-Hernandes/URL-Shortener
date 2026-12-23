import { useState } from 'react';
import type { PointerEvent } from 'react';
import { count, formatDay, formatNumber } from '../utils/format';

export type Day = { date: string; links: number; accesses: number };

/** Acessos e links criados têm escalas diferentes: dois gráficos com os mesmos dias, não dois eixos. */
export function DailyCharts({ days }: { days: Day[] }) {
  const [active, setActive] = useState<string | null>(null);
  const day = days.find(({ date }) => date === active);

  return (
    <section className="daily">
      <h2>Por dia</h2>
      <p className="readout">
        {day ? (
          <>
            <b>{formatDay(day.date)}</b> {count(day.accesses, 'acesso', 'acessos')},{' '}
            {count(day.links, 'link criado', 'links criados')}
          </>
        ) : (
          'Toque ou aponte para um dia.'
        )}
      </p>
      {/* No toque, o navegador avisa que o ponteiro saiu quando o dedo levanta: o dia continua marcado. */}
      <div onPointerLeave={(event) => event.pointerType !== 'touch' && setActive(null)}>
        <Columns title="Acessos" className="accesses" days={days} metric="accesses" active={active} onActive={setActive} />
        <Columns title="Links criados" className="links" days={days} metric="links" active={active} onActive={setActive} />
      </div>
      <details>
        <summary>Ver em tabela</summary>
        <table>
          <thead>
            <tr>
              <th>Dia</th>
              <th className="number">Acessos</th>
              <th className="number">Links criados</th>
            </tr>
          </thead>
          <tbody>
            {days.toReversed().map(({ date, accesses, links }) => (
              <tr key={date}>
                <td>{formatDay(date)}</td>
                <td className="number">{formatNumber(accesses)}</td>
                <td className="number">{formatNumber(links)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}

type ColumnsProps = {
  title: string;
  className: string;
  days: Day[];
  metric: 'accesses' | 'links';
  active: string | null;
  onActive: (date: string) => void;
};

function Columns({ title, className, days, metric, active, onActive }: ColumnsProps) {
  const top = axisTop(Math.max(...days.map((day) => day[metric])));

  // Pela posição, e não por coluna: em 90 dias, no celular, cada uma tem só 3 px.
  function pick(event: PointerEvent<HTMLElement>) {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const index = Math.floor(((event.clientX - left) / width) * days.length);
    onActive(days[Math.min(Math.max(index, 0), days.length - 1)]!.date);
  }

  return (
    <figure className={className}>
      <figcaption>{title}</figcaption>
      {/* Os valores estão na tabela; para leitores de tela, o desenho não acrescenta nada. */}
      <div className="plot" aria-hidden="true">
        {[top, top / 2, 0].map((tick) => (
          <div key={tick} className="tick" style={{ bottom: `${(tick / top) * 100}%` }}>
            <span>{formatNumber(tick)}</span>
          </div>
        ))}
        <div className="columns" onPointerDown={pick} onPointerMove={pick}>
          {days.map((day) => (
            <div key={day.date} className={day.date === active ? 'column active' : 'column'}>
              <div style={{ height: `${(day[metric] / top) * 100}%` }} />
            </div>
          ))}
        </div>
      </div>
      <div className="dates" aria-hidden="true">
        <span>{formatDay(days[0]!.date)}</span>
        <span>hoje</span>
      </div>
    </figure>
  );
}

/** Topo do eixo: o menor número redondo (2, 4, 6, 8, 10, 20, 40...) que cabe o maior valor. */
function axisTop(max: number) {
  for (let scale = 1; ; scale *= 10) {
    const top = [2, 4, 6, 8, 10].find((step) => step * scale >= max);
    if (top) return top * scale;
  }
}
