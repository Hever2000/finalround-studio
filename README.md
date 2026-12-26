# FinalRound Studio

PWA para preparar la música de shows, clases y competencias, pensada para bailarines, profesores y coreógrafos. Trabaja en tu dispositivo: no usa servidores ni cuentas, y no sube archivos.

Es un proyecto independiente de FinalRound. Comparten identidad visual, no código.

Se importan canciones MP3 o WAV, se cortan, se separan, se combinan y se les cambia la velocidad, el tono o el volumen. Las canciones quedan guardadas en «Mis canciones» para usarlas en otros proyectos. El resultado se exporta como MP3 o WAV. Los proyectos se guardan solos y se pueden seguir editando.

**Estado:** primera versión completa, probada en Chrome de escritorio. Falta probarla en un iPhone y un Android reales, en Safari y en Firefox.

- [Arquitectura y decisiones técnicas](docs/arquitectura.md)
- [Audio: cómo se importa, se escucha y se exporta](docs/audio.md)

## Requisitos

- Node 20.19 o superior.
- Google Chrome, solo para las pruebas e2e y para regenerar los iconos.

## Desarrollo

```bash
npm install
npm run dev
```

Abre en `http://localhost:5183`. El almacenamiento necesita `localhost` o HTTPS: por HTTP desde otro equipo de la red, la app avisa que no puede guardar.

El service worker no se registra en desarrollo. Para probar la instalación o el modo sin conexión:

```bash
npm run build
npm run preview
```

| Comando | Qué hace |
| --- | --- |
| `npm run typecheck` | Revisa los tipos |
| `npm run lint` | Revisa el código con oxlint |
| `npm test` | Corre las pruebas unitarias |
| `npm run e2e` | Corre las pruebas en Chrome, contra el último `npm run build` |
| `npm run icons` | Vuelve a dibujar los iconos de la app |

Para correr las pruebas e2e sin hacer un build, con `npm run dev` andando:

```bash
E2E_URL=http://localhost:5183 npm run e2e
```

En PowerShell: `$env:E2E_URL='http://localhost:5183'; npm run e2e`.

## Despliegue en Cloudflare Pages

La dirección de destino es https://finalround-studio.pages.dev. Cada push a `main` corre lint, pruebas, build y e2e en GitHub Actions (`.github/workflows/ci.yml`). Si todo pasa, publica ese mismo build y comprueba que el sitio lo sirva. Los pull requests se verifican, pero no se publican.

El proyecto `finalround-studio` tiene que existir en Cloudflare Pages antes de la primera publicación. También hacen falta dos secretos del repositorio, en Settings → Secrets and variables → Actions:

- `CLOUDFLARE_API_TOKEN`: un token con el permiso Account / Cloudflare Pages / Edit.
- `CLOUDFLARE_ACCOUNT_ID`: el identificador de la cuenta de Cloudflare.

Para publicar a mano, si Actions no está disponible (requiere Node 22.19 o superior y `npx wrangler@4 login`):

```sh
npm run build
npx wrangler@4 pages deploy dist --project-name finalround-studio --branch main
```

Antes de cambiar algo del hosting:

- **No actives nada en Cloudflare que modifique el HTML**, como la inyección automática de Web Analytics. El service worker verifica `index.html` byte a byte y las actualizaciones dejarían de instalarse.
- **La dirección es definitiva.** Los proyectos y las canciones quedan en el navegador, atados a ella: en otra dirección no aparecen.
- **El proyecto de Pages es de subida directa** y no se puede conectar después a un repositorio: habría que crear otro, con otra dirección. Por eso publica Actions y no Cloudflare.
- **No agregues un `404.html` en la raíz** ni un `_redirects` con `/* /index.html 200`. Sin ellos, Pages responde `index.html` en rutas como `/projects` o `/editor/…`, que no existen como archivos. El de `public/assets` es a propósito: un archivo que falta ahí da 404 en vez de recibir el HTML de la app.

Es un sitio estático, sin Functions. Las cabeceras de caché y seguridad están en `public/_headers`. En otro hosting hacen falta HTTPS, esas cabeceras y una regla que responda `index.html` en las rutas de la app; en nginx, `try_files $uri $uri/ /index.html;`.

## Instalación

- **Android y computadora:** en Chrome o Edge, con el botón «Instalar» del inicio o desde el menú del navegador.
- **iPhone y iPad:** en Safari, tocá Compartir y elegí «Agregar a inicio». Conviene hacerlo antes de importar canciones: Safari y la app instalada pueden no compartir los datos.

## Estructura

```
src/
  app/        arranque, rutas, pantalla de error y aviso de actualización
  features/   home, projects, songs, editor, import, export y waveform (la onda)
  ui/         componentes sin datos
  core/       base de datos, archivos, textos, tema, PWA y motor de audio
  domain/     modelo y operaciones de edición, sin dependencias
tests/unit/   pruebas unitarias
e2e/          pruebas en el navegador
```

## Licencias

Las fuentes Golos Text y Sofia Sans Condensed usan la licencia OFL. Los textos están en `public/fonts`.
