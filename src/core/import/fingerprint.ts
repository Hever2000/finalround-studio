/** De a 4 MB: un WAV largo no entra entero en la memoria de un teléfono. */
const CHUNK_BYTES = 4 * 1024 * 1024;

const sha256 = async (data: BlobPart): Promise<ArrayBuffer> => crypto.subtle.digest('SHA-256', await new Blob([data]).arrayBuffer());

/**
 * Identifica un archivo por todo su contenido. El navegador no sabe calcular un hash
 * de a partes, así que se calcula uno por parte y después el de todos juntos. Mirar
 * solo algunas partes confundiría dos versiones de una canción que miden lo mismo.
 */
export async function fingerprintOf(file: Blob, signal?: AbortSignal): Promise<string> {
  const digests: ArrayBuffer[] = [];
  for (let from = 0; from < file.size; from += CHUNK_BYTES) {
    signal?.throwIfAborted();
    digests.push(await sha256(file.slice(from, from + CHUNK_BYTES)));
  }
  const bytes = new Uint8Array(await sha256(new Blob(digests)));
  return `${file.size}-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}
