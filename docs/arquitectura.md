# Arquitectura

## Principios

- **Edición no destructiva.** Un proyecto es una lista de instrucciones sobre las canciones, que nunca se modifican. Deshacer es volver a la lista anterior.
- **Un solo motor de render.** Reproducir y exportar usan el mismo código: el archivo suena igual que la previsualización. Está explicado en [audio.md](audio.md).
- **Memoria constante.** El audio decodificado se guarda en disco y se lee por tramos. Una canción de 4 minutos ocupa unos 42 MB en PCM, y varias juntas no entran en la memoria de un teléfono.
- **Local-first.** Todo queda en el dispositivo. No hay cuentas ni servidores.
- **Sin `SharedArrayBuffer`.** Exige cabeceras de aislamiento que complican el hosting.

## Capas

| Carpeta | Contiene | Puede importar |
| --- | --- | --- |
| `domain` | Modelo, operaciones, historial, volumen | Solo `domain` |
| `core` | Base de datos, archivos, textos, tema, PWA, audio | `domain`. Nunca React ni la interfaz |
| `ui` | Componentes sin datos | Solo los textos (`@/core/i18n`) |
| `features` | Pantallas | `ui`, `core`, `domain`, y otras funcionalidades por su `index.ts` |
| `app` | Arranque y rutas | Todo; las funcionalidades, por su `index.ts` |

`tests/unit/architecture.test.ts` hace cumplir estos límites.

## Modelo

El tiempo se cuenta en **frames enteros a 44100 Hz**. Con segundos decimales, cada corte acumularía error.

- `Source`: una canción importada. Vive en la biblioteca, no en un proyecto.
- `Clip`: un tramo `[start, end)` de una canción, con volumen, silencio, velocidad, semitonos, repeticiones, fades, y la transición o el silencio (`gap`) con el clip anterior.
- `Project`: los clips en orden, más el volumen, los fades y la normalización generales.

`start` y `end` son frames de la canción. Los fades, las transiciones y los silencios son frames de salida, ya con la velocidad y las repeticiones aplicadas.

### Línea de tiempo

`layoutProject` calcula dónde empieza y termina cada clip. No se guarda: sale siempre de los clips. Recorta cada transición a lo que entra, de modo que **nunca suenan más de dos clips a la vez**. El valor pedido se conserva en el clip y vuelve a contar si después hay lugar.

### Silencios entre bloques

`Clip.gap` son los frames de silencio **antes** del clip. Sin valor es 0, y así son todos los proyectos anteriores. El primero también puede tenerlo.

Es relativo: correr un clip, eliminarlo o cambiarle la velocidad corre a todos los que siguen y conserva sus distancias. Recortar un borde es la excepción: no mueve a nadie. Silencio y transición son las dos caras de la misma distancia, así que se excluyen: poner uno quita la otra. `shiftClip` pasa de una al otro de forma continua. A la derecha achica la transición y después abre el silencio; a la izquierda frena en el borde del anterior.

| Al… | El silencio… |
| --- | --- |
| Cortar un clip | Queda en la primera parte. En un silencio no hay qué cortar |
| Eliminar o cambiar de orden | Se va o viaja con su clip |
| Duplicar | La copia queda pegada |
| Quedarse con un clip | Se va: la pieza empieza en él |
| Recortar un borde | Ocupa lo que se quitó. Al estirarlo, se achica |

El tope de 5 minutos (`LIMITS.gap`) vale al ponerlo a mano. El que deja un recorte puede pasarlo: si no, los demás se correrían.

### Recortar un borde

`trimEdge` cambia el comienzo o el final de un clip y deja a los demás en el mismo frame. Los silencios nuevos no se suman ni se restan: salen de las posiciones que ya había en `layoutProject` (`placeAt`). Así no se junta error de redondeo con otra velocidad o con repeticiones.

- Hacia adentro, primero achica la transición y después abre el silencio.
- Hacia afuera ocupa el silencio y frena en el vecino. No lo empuja ni se funde con él. El primero frena en el comienzo de la pieza, y todos en los límites de la canción.
- No puede quedar más corto que la transición de su otro borde: ese vecino se correría.
- Con repeticiones o a menos velocidad, un frame de la canción ocupa varios de salida. Al frenar pueden sobrar unos pocos sin cubrir; la interfaz lo muestra como un corte.

`trimClip` hace lo mismo, pero lo que sigue se acerca o se aleja. Lo usa el panel de transición, donde lo que se ajusta es la unión.

### Operaciones

Son funciones puras `(proyecto, datos) => proyecto`. Si no hay nada que cambiar devuelven **la misma referencia**, y así el historial no suma pasos vacíos.

Cortar nunca cambia lo que se escucha ni la duración, salvo un frame de redondeo por corte. De ahí salen tres reglas:

- A menos de 10 ms de un borde, el corte no se hace.
- Dentro de una transición, el corte va al borde más cercano de la transición. En el medio la acortaría.
- Un clip que se repite se separa en las vueltas enteras de cada lado y las dos partes de la vuelta cortada.

### Fades cortados

Al cortar dentro de un fade, cada parte se queda con su pedazo de la curva original. Mover el corte, o dejar el fade en una sola parte, cambiaría lo que se escucha.

El pedazo se guarda en el clip: `fadeIn` o `fadeOut` es la curva entera, y `fadeInOffset` o `fadeOutOffset`, cuántos de sus frames quedaron afuera, del lado del silencio. Sin esos campos el fade es común, y así son todos los guardados antes. `clipFades` da la curva que de verdad suena; la usan el render, la onda y el panel.

| Al… | Un pedazo de curva… |
| --- | --- |
| Duplicar o mover | Queda igual en cada copia |
| Cambiar la velocidad o las repeticiones de un bloque | Se estira con la música: el volumen en los bordes no cambia. Un fade común conserva sus segundos |
| Recortar el borde cortado | Sigue la curva: devolver el borde a su lugar la recupera |
| Recortar el borde donde está el silencio | Se corre con el borde, como un fade común |
| Elegir otra duración en «Fundidos» | Se reemplaza por un fade común de ese lado |

Si dos partes contiguas ya no coinciden, porque se cambió una sola, la unión lleva una rampa de 5 ms. Si el volumen salta a más del doble o a menos de la mitad, baja a cero 2 ms de cada lado, como un corte directo.

Límite conocido, con o sin fades: el render lee de corrido una copia que empieza en el mismo frame que otra parte de esa canción, porque así reconoce los loops cortados. Si se corta una canción justo en el frame donde empieza una copia posterior, esa unión pasa de corte directo a costura de loop, y cambian unos 10 ms.

### Volumen

`integratedLoudness` mide según ITU-R BS.1770, a partir de bloques de 100 ms ya ponderados. `normalizationGainDb` lleva cada canción a -14 LUFS, con un ajuste de entre -24 y +12 dB. Mide todo lo que el proyecto usa de esa canción y no cada clip: si no, cortarla emparejaría sus partes suaves y fuertes.

## Almacenamiento

| Dónde | Qué |
| --- | --- |
| IndexedDB `finalround-studio` | `projects`, `sources` y `analyses` (picos y volumen) |
| OPFS `pcm/{id}.s16` | Audio decodificado: Int16 estéreo intercalado, 44100 Hz |
| OPFS `exports/{pestaña}.{id}.{formato}` | Archivos exportados |
| `localStorage` `finalround-studio.theme` | `light` para el tema claro. Sin valor, oscuro |
| `localStorage` `finalround-studio.install-hint` | Existe si la persona ocultó el aviso para instalar la app |
| `localStorage` `finalround-studio.draft.{id}` | Borrador de un proyecto que se cerró sin terminar de guardar |

El PCM se escribe desde un worker y se lee desde cualquier hilo. Al importar, **el archivo se escribe antes que la fila** en `sources`: una canción guardada siempre tiene su audio.

### Biblioteca de canciones

Una canción importada queda en «Mis canciones» hasta que la persona la elimina, la use algún proyecto o no. Borrar un proyecto no la toca. Al abrir la app, `collectGarbage` solo borra archivos de audio **sin fila**, que deja una importación interrumpida. Si alguna pestaña está importando, o el navegador no tiene candados para saberlo, conserva los de la última hora.

**Importar de nuevo no duplica.** `Source.fingerprint` identifica el archivo: su tamaño más un SHA-256 de todo el contenido. Como el navegador no calcula un hash de a partes, se calcula uno cada 4 MB y después el de todos juntos: nunca hay más de 4 MB en memoria. Mirar solo algunas partes sería más rápido, pero confundiría dos versiones de una canción que miden lo mismo.

- Si la fila existe y su audio también, se usa esa canción sin decodificar.
- Si el navegador borró el audio, se escribe otra vez **con el mismo id**: los proyectos que la usan lo recuperan.
- Las canciones de antes no tienen huella. Se reconocen al decodificar, porque el análisis coincide valor por valor, y ahí se les guarda.

La huella se busca recorriendo las filas, que son pocas y chicas. No hace falta un índice, y así la base sigue en la versión 1, sin migración.

**Eliminar** (`removeSong`) borra la fila, el análisis y el archivo. Antes toma el candado de cada proyecto que la usa, contando los borradores; si uno está abierto en otra pestaña, no borra nada y dice cuál. Límite conocido: un proyecto abierto en otra pestaña que ya no usa la canción no la protege, y deshacer ahí la traería sin audio.

### Borradores

Al cerrar o recargar, IndexedDB puede no llegar a guardar. Por eso, al ocultarse la página, lo que falta guardar se copia a `localStorage`, que escribe en el momento.

- Al abrir la app, antes de mostrar nada, un borrador más nuevo que lo guardado lo reemplaza. También al abrir ese proyecto.
- Guardar o eliminar el proyecto borra su borrador. Sin proyecto guardado, el borrador se descarta: uno eliminado no vuelve.

### Varias pestañas

Usan candados del navegador (Web Locks), que se sueltan solos si la pestaña se cierra o se cae. Un navegador que no los tenga no bloquea nada.

- **Un proyecto se abre en una sola pestaña.** Si no, el último en guardar pisaría al otro. La segunda espera 1,5 s, que alcanza para una recarga, y después lo explica. Tampoco se puede eliminar ni renombrar desde la lista mientras esté abierto en otra.
- **Cada pestaña es dueña de lo que exporta.** Se limpia lo propio y lo de las pestañas que ya no están.
- **Importar toma un candado** (`claimImports`) antes de escribir audio, y lo suelta con la canción ya guardada. Así la limpieza de otra pestaña no borra un archivo en uso.

## PWA

El service worker guarda la app completa para usarla sin conexión. Una versión nueva se avisa y espera a que la persona toque «Actualizar»: recargar sola podría cortar una importación o una exportación. Antes de recargar espera a que termine lo registrado con `beforeReload`, por ejemplo guardar el proyecto abierto. Mientras se importa o se exporta, el aviso no deja actualizar.

`core/jobs` cuenta esas importaciones y exportaciones. Mientras haya alguna, además, la pantalla no se apaga sola (Wake Lock), porque iOS puede frenar una página con el teléfono bloqueado.

Si la app no llega a abrir, `public/boot-check.js` cambia el logo del arranque por una explicación: enseguida si su script falla o el navegador no lo entiende, y a los 30 segundos en cualquier otro caso. Es un script clásico y con sintaxis vieja, para que ande donde la app no.

El inicio ofrece instalar la app: con un botón si el navegador lo permite, o con los pasos en iOS. Ahí aclara que la app instalada empieza vacía, porque no comparte los datos con Safari. `listenForInstall` es lo primero del arranque, porque el navegador puede avisar que se puede instalar antes de que haya algo en pantalla.

## Editor

`EditorController` tiene todo el estado del editor y es lo único que habla con el reproductor. React solo se suscribe. Usa tres almacenes, según cada cuánto cambian:

| Almacén | Contiene | Cambia |
| --- | --- | --- |
| `store` | Historial, elección, panel abierto, estado del guardado | Con cada acción |
| `position` | Cursor de reproducción | En cada cuadro, mientras suena |
| `view` | Desplazamiento y acercamiento | En cada cuadro, mientras se mueve |

- **Un gesto, un paso.** Mientras se arrastra un control, `preview` aplica cada valor sobre el proyecto como estaba al empezar, y no sobre el valor anterior. Así todo se deshace de una vez, y volver con el dedo deja todo como estaba. También el cursor, si recortar lo había corrido.
- **Un gesto cortado no cuenta.** Si el sistema lo corta, por ejemplo porque el dedo pasó a desplazar el panel, `cancelPreview` vuelve a como estaba al empezar. Escape hace lo mismo al arrastrar un bloque. Si en el medio pasa otra cosa, como una canción que termina de importarse, el bloque se suelta ahí y lo que siga moviéndose el dedo no cambia nada.
- **El bucle** es de la pieza entera o de un clip, por su id (`Loop`). Se decide al prenderlo: elegir otro no lo cambia, sigue al clip si se mueve o se recorta, y se apaga si el clip desaparece o si no deja escuchar la transición que se pidió.
- **Guardado.** Enseguida, o 600 ms después del último valor si se arrastra un control. También al salir o al pasar a segundo plano. Si falla, queda un aviso fijo con la opción de reintentar.
- **Salir.** Pregunta antes si hay cambios que no se pudieron guardar, canciones importándose o un archivo creándose, también con el botón Atrás.
- **Proyectos sin usar.** Uno que se cierra sin canciones, sin cambios y sin nombre propio se borra, si lo guardado también está así. La página puede cerrarse antes de llegar a borrarlo: por eso las listas no los muestran (`listUsed`) y al abrir la app se borran los que quedaron (`removeUnused`), salvo los abiertos en otra pestaña, los de la última hora y los que tienen algo en un borrador.

### Onda

La regla y los bloques se dibujan en un canvas, solo lo visible y solo cuando algo cambia. El cursor es un elemento aparte: moverlo no redibuja nada.

- Las columnas están ancladas a la línea de tiempo y no a la pantalla. Si no, la onda titilaría al desplazarse.
- Los fades y las transiciones usan las mismas curvas que el audio (`core/render/curves`).
- La geometría, los gestos y los niveles son módulos sin DOM, con pruebas.
- **Controles del bloque.** El elegido muestra un tirador en cada borde y una pestaña para moverlo. `blockControls` los ubica: miden 44 px o más y nunca se pisan; en un bloque chico se corren hacia afuera.
- **Los gestos pasan todos por la misma superficie**, también los que empiezan en un control. Así dos dedos pellizcan aunque uno caiga en la pestaña, y tocar un control sin arrastrarlo es tocar la onda.
- **La escala no cambia mientras se arrastra**, aunque cambie lo que dura la pieza. Se acomoda al soltar.
- **El cursor se agarra por su posición** (`isOnPlayhead`) y no por su elemento, que no recibe el puntero. Los controles del bloque le ganan. Por eso la regla queda siempre libre: ahí está la cabeza del cursor, que se puede agarrar aunque la línea caiga justo en un tirador.
- **Arrastrar el cursor** (`startScrub`, `scrubTo`, `endScrub`) solo mueve la línea. El reproductor se pausa, salta una vez al soltar y sigue si estaba sonando. No es un paso del historial ni se guarda.

Con una pieza de 12 minutos y el procesador limitado a un cuarto (Chrome en una PC de escritorio), la mediana por cuadro fue de 12 ms al acercar y de 6 ms al desplazar o reproducir.

### Herramientas

El orden de la barra es fijo (`tools/toolList.ts`), con o sin un bloque elegido. «Más» las muestra todas. Sin un bloque elegido, las que lo necesitan toman el que está bajo el cursor; en un silencio no hay ninguno, y lo avisan.

Para agregar una herramienta: su nombre en `toolList.ts`, el icono en `toolViews.tsx`, el texto en `es.ts`, y su acción en `useToolActions.ts` o su panel en `panels.tsx`.

## Interfaz

Tema oscuro por defecto. El champagne (`--cue`) señala solo el cursor de reproducción; no se usa para nada más.

Los paneles de ajuste conviven con la onda y la reproducción: abajo en el teléfono, al costado en pantallas anchas o con el teléfono acostado. Los que piden una decisión (exportar, ordenar, cambiar el nombre) son modales. Mientras se crea un archivo, solo «Cancelar» y la cruz cierran el panel: ni el fondo, ni Escape, ni el Atrás de Android, que el navegador entrega como Escape.

En el teléfono el panel toma el lugar de la barra que lo abrió: `usePanelFocus` lleva el foco a su título y al cerrarlo lo devuelve. Los controles de reproducción se acomodan al ancho de su columna, no al de la pantalla, porque el panel al costado se lo saca. Ese ancho se mide en `rem`: así también se acomodan con la letra agrandada, y lo que no entra a lo alto se desplaza.

Los textos están en `src/core/i18n/es.ts`.
