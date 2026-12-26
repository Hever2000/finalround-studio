import { createMp3Encoder } from 'wasm-media-encoders';

// Audio sintético, sin derechos de terceros, hecho en memoria: no hay archivos que mantener.

const SAMPLE_RATE = 44100;

export interface SongFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

interface SongOptions {
  seconds: number;
  /** Hz de la nota base: distingue una canción de otra al medir lo exportado. */
  pitch: number;
  /** Golpes por minuto. */
  tempo?: number;
}

/** Intro, estrofa, puente y cierre: el volumen cambia para que la onda tenga forma. */
const sectionLevel = (progress: number): number => (progress < 0.12 ? 0.3 : progress < 0.45 ? 0.75 : progress < 0.55 ? 0.35 : progress < 0.92 ? 1 : 0.4);

/** Una nota sostenida con percusión. */
function synthesize({ seconds, pitch, tempo = 120 }: SongOptions): Float32Array {
  const samples = new Float32Array(Math.round(seconds * SAMPLE_RATE));
  const beat = (60 / tempo) * SAMPLE_RATE;
  let noise = 12345;
  for (let i = 0; i < samples.length; i += 1) {
    const time = i / SAMPLE_RATE;
    const sinceBeat = (i % beat) / SAMPLE_RATE;
    const sinceHalf = ((i + beat / 2) % beat) / SAMPLE_RATE;
    noise = (noise * 1103515245 + 12345) & 0x7fffffff;
    const note = Math.sin(2 * Math.PI * pitch * time) * (0.6 + 0.4 * Math.exp(-sinceBeat * 5));
    const kick = Math.sin(2 * Math.PI * 58 * sinceBeat) * Math.exp(-sinceBeat * 14);
    const hat = (noise / 0x3fffffff - 1) * Math.exp(-sinceHalf * 40);
    samples[i] = sectionLevel(i / samples.length) * (0.38 * note + 0.4 * kick + 0.12 * hat);
  }
  return samples;
}

export function wavSong(name: string, options: SongOptions): SongFile {
  const samples = synthesize(options);
  const file = emptySong(name, options.seconds);
  for (const [i, sample] of samples.entries()) file.buffer.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sample)) * 32767), 44 + i * 2);
  return file;
}

/** En silencio: para las pruebas que necesitan una importación larga, y no su sonido. */
export function emptySong(name: string, seconds: number): SongFile {
  const bytes = Math.round(seconds * SAMPLE_RATE) * 2;
  const buffer = Buffer.alloc(44 + bytes);
  buffer.write('RIFF', 0, 'latin1');
  buffer.writeUInt32LE(36 + bytes, 4);
  buffer.write('WAVEfmt ', 8, 'latin1');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'latin1');
  buffer.writeUInt32LE(bytes, 40);
  return { name: `${name}.wav`, mimeType: 'audio/wav', buffer };
}

export async function mp3Song(name: string, options: SongOptions): Promise<SongFile> {
  const encoder = await createMp3Encoder();
  encoder.configure({ sampleRate: SAMPLE_RATE, channels: 1, bitrate: 128 });
  // El codificador reutiliza su memoria: cada parte se copia antes de pedir la siguiente.
  const buffer = Buffer.concat([Buffer.from(encoder.encode([synthesize(options)])), Buffer.from(encoder.finalize())]);
  return { name: `${name}.mp3`, mimeType: 'audio/mpeg', buffer };
}
