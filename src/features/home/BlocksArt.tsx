const BARS = 20;
const WIDTH = 8;
const STEP = 12;
const BLOCK = BARS * STEP + 12;

/** Alturas de una canción inventada, entre 0 y 1: siempre las mismas. */
const heights = (seed: number): number[] => Array.from({ length: BARS }, (_, index) => 0.3 + 0.38 * Math.abs(Math.sin(index * 0.9 + seed)) + 0.22 * Math.abs(Math.sin(index * 2.3 + seed * 2)));

/** Dos fragmentos separados por un silencio, como se ven en el editor. Decorativo: ocupa el lugar de los proyectos hasta que haya uno. */
export function BlocksArt() {
  return (
    <svg viewBox={`0 0 ${BLOCK * 2 + 96} 300`} aria-hidden="true" className="w-full self-center">
      <Block x={0} seed={1} className="fill-surface" />
      <rect x={BLOCK + 10} y="1" width="76" height="298" rx="14" className="fill-none stroke-line" strokeWidth="2" strokeDasharray="7 8" />
      <Block x={BLOCK + 96} seed={4} className="fill-raised" />
    </svg>
  );
}

function Block({ x, seed, className }: { x: number; seed: number; className: string }) {
  return (
    <g transform={`translate(${x})`}>
      <rect width={BLOCK} height="300" rx="14" className={className} />
      {heights(seed).map((height, index) => (
        <rect key={index} x={8 + index * STEP} y={150 - height * 120} width={WIDTH} height={height * 240} rx={WIDTH / 2} className="fill-wave" />
      ))}
    </g>
  );
}
