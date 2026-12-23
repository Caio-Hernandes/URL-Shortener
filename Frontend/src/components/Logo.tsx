const NAME = 'Encurtador';
// Largura das letras na fonte Archivo, em %: a primeira é a mais larga; a última, a mais estreita.
const WIDEST = 125;
const NARROWEST = 62;

const letters = [...NAME].map((letter, i) => ({
  letter,
  width: WIDEST - ((WIDEST - NARROWEST) * i) / (NAME.length - 1),
}));

/** O nome vai de esticado a espremido, como o título da página de encurtar. */
export function Logo() {
  return (
    <a className="logo" href="/" aria-label={`${NAME}, página inicial`}>
      {letters.map(({ letter, width }, i) => (
        <span key={i} style={{ fontStretch: `${width}%` }} aria-hidden="true">
          {letter}
        </span>
      ))}
    </a>
  );
}
