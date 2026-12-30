# Audio

Cómo se importa, se escucha y se exporta. El modelo de edición está en [arquitectura.md](arquitectura.md).

## Qué se evaluó

| Opción | Por qué no, o para qué sí |
| --- | --- |
| Nodos de Web Audio (`AudioBufferSourceNode`, `playbackRate`) | Cambian el tono junto con la velocidad. Además exigen la canción entera decodificada: unos 85 MB por cada 4 minutos |
| `decodeAudioData` | Decodifica todo de una vez en memoria. Varias canciones juntas cierran la pestaña en un iPhone |
| `OfflineAudioContext` para exportar | Devuelve el resultado completo en memoria, y sería otro motor distinto del que se escucha |
| `AudioWorklet` | **Sí**, solo para sacar el audio. El cálculo va en un worker: el hilo de audio no puede leer archivos ni demorarse |
| ffmpeg.wasm | Son unos 30 MB de descarga y trabaja con archivos enteros en memoria. La versión con hilos necesita cabeceras COOP y COEP |
| SoundTouch | Se midió `soundtouchjs`: los golpes se corren hasta unos 60 ms a 0,75×, y se pierde más de medio segundo del final |
| Rubber Band | Muy buena calidad, pero es GPL o licencia comercial |
| **Signalsmith Stretch** | **Sí**: MIT, 64 KB, y con una latencia conocida que permite alinearlo y dar la duración exacta |
| **mpg123** y **LAME** en WebAssembly | **Sí**: trabajan por partes. LGPL, en módulos separados y sin modificar |

Las licencias están en `public/third-party-licenses.txt`.

## Recorrido

```
archivo ─► decodificar ─► 44,1 kHz ─► Int16 ─► OPFS        core/import
                                        └► picos y volumen ─► IndexedDB

OPFS ─► voces ─► volumen y fades ─► suma ─► general ─► limitador   core/render
                                                           │
                      ┌────────────────────────────────────┤
                      ▼                                    ▼
        worker ─► AudioWorklet            WAV / MP3 ─► OPFS ─► File
             core/playback                      core/export
```

Todo es estéreo a 44100 Hz. Cada paso trabaja por partes: **la memoria no depende de cuánto dure la canción**.

Los workers y el worklet son envoltorios finos. La lógica está en módulos comunes que se prueban en Node con los mismos binarios.

### Importación

- El formato se reconoce por el contenido, no por la extensión.
- MP3: capa III. Las etiquetas del principio y del final (ID3, APE, Lyrics3) se saltean: el decodificador tomaría una imagen por audio. El primer cuadro se busca en el primer MB.
- Si un MP3 cambia de frecuencia en el medio, como varios archivos pegados, cada parte se convierte con la suya. Un cambio de menos de 10 cuadros es un cuadro dañado y no cuenta.
- WAV: enteros de 8, 16, 24 y 32 bits, y flotantes de 32 y 64. Tolera bloques desconocidos y tamaños mal declarados. También RF64 y BW64, los de más de 4 GB.
- El cambio de frecuencia usa un filtro propio (sinc con ventana de Kaiser). Hasta 20 kHz varía menos de 0,05 dB, y lo que no entra queda por debajo de -80 dB.
- La ponderación K de BS.1770 está recalculada para 44,1 kHz: la norma solo la da para 48.
- Antes de decodificar se calcula la huella del archivo: si ya está guardado, se usa esa canción ([biblioteca](arquitectura.md#biblioteca-de-canciones)).
- Se importa una canción por vez, en un worker que se cierra al terminar.
- «El archivo está dañado» sale solo si lo rechaza el decodificador. Un archivo que el sistema no entrega, un worker que se cae o el almacenamiento que falla tienen su propio aviso.

### Render

`ProjectRenderer` entrega el proyecto de a bloques. Lo usan la reproducción y la exportación.

- **Voces.** Los clips contiguos de la misma canción, con la misma velocidad y el mismo tono, se leen de corrido. Por eso cortar no cambia ni un bit. Lo mismo vale para un loop cortado y para varias partes repetidas juntas.
- **Sin cambio de velocidad ni tono**, el audio se copia tal cual.
- **Loops.** Cada unión mezcla 10 ms con lo que seguía en la canción. Se corrige según el parecido entre los dos lados: a potencia constante, un loop bien cortado daría un golpe de +3 dB. Si el loop llega al final del archivo no hay con qué mezclar, y la unión es directa.
- **Cortes directos.** Fades de 2 ms de cada lado. Entre partes contiguas con distinto volumen, una rampa de 5 ms.
- **Silencios entre bloques del editor.** Cero exacto, también en el WAV, con los mismos fades de 2 ms en los bordes. Separan las voces: dos partes de una canción con un silencio en el medio ya no se leen de corrido. Al juntarlas vuelven a sonar igual que antes de cortar, bit por bit.
- **Transiciones.** Potencia constante. **Fades**: coseno elevado, hasta cero exacto. Uno cortado sigue de una parte a la otra sin cambiar ni un bit ([reglas](arquitectura.md#fades-cortados)).
- **Limitador.** Techo de -1 dBFS, con 5 ms de anticipación ya compensados. Si nada lo supera, no modifica nada.

El binario de Signalsmith Stretch está en `src/core/audio/vendor`. Se extrajo sin cambios del paquete npm `signalsmith-stretch` 1.3.2, que solo ofrece un nodo de Web Audio. Sus funciones tienen nombres minificados, declarados en `stretch.ts`: **hay que actualizar los dos juntos**. SHA-256: `83869197b3c5ebf9fc8c517a1586aef1ecf77404842218d62b9c0e82882d8ca3`.

### Reproducción

El worker calcula hasta 1,75 s por adelantado y manda los bloques directo al hilo de audio. Si el navegador no permite ese canal, pasan por la página.

- Cada salto o cambio abre una **época**. Los bloques de épocas viejas se descartan.
- En un cambio en vivo sigue sonando lo anterior hasta que llega lo nuevo, que entra en el mismo frame.
- El hilo de audio informa en qué instante de su reloj suena cada posición. La página resta la latencia de salida, así que el cursor sigue lo que se escucha.
- Si faltan datos hay silencio, y después sigue desde el mismo punto.
- Un bucle que entra en un solo bloque se calcula una vez y se repite: rehacer cada vuelta de 10 ms tardaría casi lo mismo que dura.
- Con todo cargado, si a los 4 s no sonó nada y el reloj de audio no avanzó, se cierra la salida y se avisa. El siguiente play crea otra. En iOS el contexto puede quedar interrumpido, o decir que anda con el reloj quieto.
- En iOS, al pasar a segundo plano se pausa y se cierra el contexto, que si no puede volver mudo. El siguiente play crea otro.

### Exportación

- WAV de 16 bits o 24. El de 16 lleva dither triangular solo donde el audio cambió: una canción sin cambios, que no pasa el techo del limitador, sale idéntica muestra por muestra.
- Un WAV de más de 4 GB no entra en el formato: se avisa antes de empezar. Son más de 6 horas en 16 bits y más de 4 en 24.
- MP3 de 128, 192 o 320 kbps constantes.
- Se escribe por partes en OPFS (`exports/`). El `File` que se entrega lee de ahí, y vale **hasta la exportación siguiente de esa pestaña**, o hasta cerrarla.
- El MP3 lleva una etiqueta Info/LAME propia, con el silencio que agrega el formato. Los reproductores que la leen dan la duración exacta.
- LAME baja el volumen un 5 % a 128 kbps y un 3 % a 192. Se compensa antes de codificar.
- Un bloque del editor, solo, se exporta como una pieza de un clip (`soloProject`): sin el vecino con el que se funde y sin los fades generales. La normalización se mide en el proyecto entero, para que suene igual que en la pieza.
- El mismo proyecto da siempre el mismo archivo, byte a byte.

## Medidas

Chrome en una PC de escritorio, con una canción de 4 minutos. «×» es cuántas veces más rápido que el tiempo real.

| Operación | Resultado |
| --- | --- |
| Importar WAV de 48 kHz y 24 bits | 3,5 s (69×) |
| Importar MP3 de 192 kbps | 2,2 s (108×) |
| Exportar WAV, sin y con cambio de velocidad | 145× y 45× |
| Exportar MP3, sin y con cambio de velocidad | 48× y 28× |
| Primer play, con todo por cargar | 340 ms |
| Play después de una pausa | 37 ms |
| Un cambio en vivo se empieza a oír | 50 ms |

Las exportaciones se midieron con el proyecto sonando al mismo tiempo.

Memoria, medida en Node e incluida la basura sin recolectar:

| Operación | Pico |
| --- | --- |
| Importar 4 minutos | 20 a 23 MB |
| Calcular 10 minutos | 29 a 33 MB |

Cada voz retiene unos 330 KB de PCM, más 1,2 MB si cambia la velocidad o el tono. Suenan dos voces a la vez como máximo. El adelanto de reproducción ocupa unos 620 KB.

En disco, una canción ocupa 10 MB por minuto.

Después de medir en Chrome se aceleraron dos cálculos. En Node, en la misma PC, con 4 minutos de audio:

| Cálculo | Antes | Ahora |
| --- | --- | --- |
| Picos y volumen al importar | 1,9 s | 0,2 s |
| Volumen parejo de 3 canciones, en cada cambio | 2,9 ms | 0,06 ms, o 0,01 si se usan las mismas partes |

## Límites conocidos

- Un MP3 grabado por encima de 0 dBFS se recorta al importar.
- Con cambios de velocidad, algunos golpes pueden correrse hasta unos 23 ms. Se vio a 1,25× con un clic sobre un tono sostenido. Con clics solos el error es menor a 1 ms, y un bombo a 0,75× empieza unos 5 ms antes.
- La calidad se midió con señales de prueba. Falta escucharla con canciones reales.
- Al cambiar el tono, los graves pueden desafinar hasta unos 17 centésimos de semitono. Desde 440 Hz son menos de 5.
- De un archivo con más de dos canales se usan solo los dos primeros.
- El limitador mira muestras, no picos reales: un MP3 de bitrate bajo puede superar apenas los -1 dBFS.
- No se importan M4A, AAC, FLAC ni OGG.

## Sin probar

- **Ningún iPhone ni Android real.** Lo de iOS sigue comportamientos documentados y se simuló en Chrome de escritorio.
- Safari y Firefox.
- Compartir archivos con el menú del sistema.
- Las medidas en un teléfono: hay que esperar varias veces menos velocidad que en la tabla.
- La memoria total del proceso en iOS, que incluye la del propio navegador.
