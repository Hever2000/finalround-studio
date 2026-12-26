/** Generador fijo: los casos son siempre los mismos. */
export function randomizer(seed: number) {
  const next = () => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return seed / 2 ** 32;
  };
  const between = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  return { between, pick: <T,>(values: readonly T[]): T => values[between(0, values.length - 1)]! };
}
