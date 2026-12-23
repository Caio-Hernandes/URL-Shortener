const number = new Intl.NumberFormat('pt-BR');
const percent = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 0 });
const dayMonth = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
// O mesmo fuso em que o servidor conta os dias.
const fullDate = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' });

export const formatNumber = (value: number) => number.format(value);
export const formatPercent = (value: number) => percent.format(value);
/** "2026-12-22" vira "22 de dez.". */
export const formatDay = (date: string) => dayMonth.format(new Date(date));
export const formatDate = (instant: string) => fullDate.format(new Date(instant));
/** "1 acesso", "2 acessos". */
export const count = (value: number, singular: string, plural: string) =>
  `${formatNumber(value)} ${value === 1 ? singular : plural}`;
