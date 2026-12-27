import './maker-mark.css';

/**
 * Who makes a model, by the name shown to people. The key gives the colour in maker-mark.css, and two letters stand
 * for each that has no logo here. The third word is there for a maker whose logo is shown: brand/makers/KEY.svg, in
 * its own colours, or in black and white where the maker has it so. Without that word it is letters everywhere.
 */
const MAKERS: Readonly<Record<string, readonly [key: string, letters: string, logo?: 'colours' | 'black']>> = {
  Ai2: ['ai2', 'A2', 'colours'],
  Alibaba: ['alibaba', 'Al', 'colours'],
  Anthropic: ['anthropic', 'An', 'black'],
  Google: ['google', 'Go', 'colours'],
  Meta: ['meta', 'Me', 'colours'],
  Mistral: ['mistral', 'Mi', 'colours'],
  NVIDIA: ['nvidia', 'Nv', 'colours'],
  OpenAI: ['openai', 'Op', 'black'],
  Recursive: ['recursive', 'Re'],
  'Thinking Machines': ['thinking-machines', 'TM'],
};

/** One nobody listed has the colour of all others and the first letters of its name. */
export function makerOf(name: string | null): { key: string; letters: string; logo?: 'colours' | 'black' } {
  const [key, letters, logo] = name && Object.hasOwn(MAKERS, name) ? MAKERS[name]! : ['other', name?.trim().slice(0, 2) || '?'] as const;
  return { key, letters, logo };
}

const RING = 2.5;

/** The mark inside a drawing, round for an online service and square for a model on one's own computer: the maker's logo in a ring of its colour, or its letters on that colour. `data-maker` on something around it gives the colour. */
export function MakerShape({ maker, online, x, y, r }: { maker: string | null; online: boolean; x: number; y: number; r: number }) {
  const { key, letters, logo } = makerOf(maker);
  const shape = (half: number, paint: { fill?: string; className?: string }) => online ? <circle cx={x} cy={y} r={half} {...paint} /> : <rect x={x - half} y={y - half} width={2 * half} height={2 * half} rx={half / 2} {...paint} />;
  // The square around a logo fits whole into the round tile, so no logo is cut or changed.
  const side = (r - RING) * Math.SQRT2;
  return <>
    {shape(r, { fill: 'var(--maker)' })}
    {logo ? <>{shape(r - RING, { className: 'maker-tile' })}<image href={`/assets/maker-${key}.svg`} x={x - side / 2} y={y - side / 2} width={side} height={side} /></>
      : <text x={x} y={y} dy="0.35em" textAnchor="middle" fill="var(--maker-ink)" fontSize={r * 0.95} fontWeight={650}>{letters}</text>}
  </>;
}

/** The maker's logo, or its letters where there is none. Decorative, and always beside the name of the maker or its model. */
export function MakerMark({ maker, online, size = 24 }: { maker: string | null; online: boolean; size?: number }) {
  const { key, logo } = makerOf(maker);
  // All logos are drawn in the same square. The space around is a fixed one: a percentage would be of the table cell, not of the logo. A black one turns white in the dark.
  if (logo) return <img src={`/assets/maker-${key}.svg`} alt="" width={size} height={size} className={`shrink-0 select-none p-0.5 ${logo === 'black' ? 'dark:invert' : ''}`} />;
  return <svg data-maker={key} aria-hidden="true" className="shrink-0 select-none" width={size} height={size} viewBox="0 0 24 24"><MakerShape maker={maker} online={online} x={12} y={12} r={12} /></svg>;
}
