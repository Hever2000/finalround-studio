import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, sep } from 'node:path';
import { expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '../../src');

const files = readdirSync(ROOT, { recursive: true, encoding: 'utf8' })
  .filter((path) => /\.tsx?$/.test(path))
  .map((path) => ({ path: path.split(sep).join('/'), code: readFileSync(join(ROOT, path), 'utf8') }));

/** Lo que importa un archivo. Las rutas propias, sean con alias o relativas, quedan como `@/carpeta/…`. */
const importsOf = (path: string, code: string) =>
  [...code.matchAll(/(?:from|import|import\(|new URL\()\s*'([^']+)'/g)].map(([, specifier]) =>
    specifier!.startsWith('.') ? `@/${posix.join(posix.dirname(path), specifier!)}` : specifier!,
  );

function violations(folder: string, isForbidden: (specifier: string, path: string) => boolean): string[] {
  return files
    .filter(({ path }) => path.startsWith(`${folder}/`))
    .flatMap(({ path, code }) =>
      importsOf(path, code).filter((specifier) => isForbidden(specifier, path)).map((specifier) => `${path} -> ${specifier}`),
    );
}

it('domain no depende de ninguna otra capa ni biblioteca', () => {
  expect(violations('domain', (specifier) => !specifier.startsWith('@/domain/'))).toEqual([]);
});

it('core no conoce la interfaz', () => {
  const forbidden = /^(@\/(app|features|ui)\/|react($|\/|-dom|-router)|dexie-react-hooks)/;
  expect(violations('core', (specifier) => forbidden.test(specifier))).toEqual([]);
});

it('ui solo conoce los textos', () => {
  expect(violations('ui', (specifier) => /^@\/(app|features|core|domain)\b/.test(specifier) && specifier !== '@/core/i18n')).toEqual([]);
});

const isInternal = (specifier: string, path: string) => {
  const [, feature, inner] = /^@\/features\/([^/]+)(\/.+)?$/.exec(specifier) ?? [];
  return inner !== undefined && feature !== path.split('/')[1];
};

it('las funcionalidades no conocen la app y solo se usan entre sí por su index', () => {
  expect(violations('features', (specifier, path) => specifier.startsWith('@/app/') || isInternal(specifier, path))).toEqual([]);
});

it('la app usa cada funcionalidad por su index', () => {
  expect(violations('app', (specifier) => /^@\/features\/[^/]+\//.test(specifier))).toEqual([]);
});
