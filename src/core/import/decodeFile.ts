import { SAMPLE_RATE, type Source, type SourceAnalysis } from '@/domain/project';
import { toInt16, type StereoBlock } from '../audio/pcm';
import { PCM_CHANNELS } from '../audio/types';
import { Analyzer } from './analyzer';
import { ImportError } from './importError';
import { decodeMp3, findMp3 } from './mp3';
import { Resampler } from './resampler';
import { decodeWav, isWav, parseWav } from './wav';

const BYTES_PER_FRAME = PCM_CHANNELS * Int16Array.BYTES_PER_ELEMENT;
/** El MP3 más denso: con esto, lo estimado nunca supera lo real. */
const MAX_MP3_BYTES_PER_SECOND = 40_000;

export type DecodedFile = Pick<Source, 'frames' | 'format' | 'originalSampleRate' | 'originalChannels'> & {
  analysis: Omit<SourceAnalysis, 'sourceId'>;
};

export interface DecodeOptions {
  /** Recibe Int16 estéreo intercalado a 44100 Hz. */
  write: (samples: Int16Array) => void;
  /** Bytes que va a ocupar el audio, como mínimo. Se llama antes de escribir. */
  onSize?: (bytes: number) => Promise<void>;
  onProgress?: (progress: number) => void;
  signal?: AbortSignal;
}

interface OpenedFile extends Pick<Source, 'format' | 'originalSampleRate' | 'originalChannels'> {
  minimumBytes: number;
  blocks: AsyncGenerator<{ audio: StereoBlock; sampleRate: number; progress: number }>;
}

/** Reconoce el formato por el contenido: la extensión puede mentir. */
async function openFile(file: Blob): Promise<OpenedFile> {
  if (file.size === 0) throw new ImportError('empty');
  if (isWav(new DataView(await file.slice(0, 12).arrayBuffer()))) {
    const info = await parseWav(file);
    return {
      format: 'wav',
      originalSampleRate: info.sampleRate,
      originalChannels: info.channels,
      minimumBytes: ((info.frames * SAMPLE_RATE) / info.sampleRate) * BYTES_PER_FRAME,
      blocks: (async function* () {
        let done = 0;
        for await (const audio of decodeWav(file, info)) {
          done += audio.left.length;
          yield { audio, sampleRate: info.sampleRate, progress: done / info.frames };
        }
      })(),
    };
  }
  const info = await findMp3(file);
  if (!info) throw new ImportError('unsupported');
  return {
    format: 'mp3',
    originalSampleRate: info.sampleRate,
    originalChannels: info.channels,
    minimumBytes: ((info.end - info.start) / MAX_MP3_BYTES_PER_SECOND) * SAMPLE_RATE * BYTES_PER_FRAME,
    blocks: (async function* () {
      for await (const { sampleRate, bytesRead, ...audio } of decodeMp3(file, info)) yield { audio, sampleRate, progress: bytesRead / info.end };
    })(),
  };
}

function interleave({ left, right }: StereoBlock): Int16Array {
  const samples = new Int16Array(left.length * PCM_CHANNELS);
  for (let i = 0; i < left.length; i += 1) {
    samples[i * PCM_CHANNELS] = toInt16(left[i]!);
    samples[i * PCM_CHANNELS + 1] = toInt16(right[i]!);
  }
  return samples;
}

/** Decodifica, lleva a 44100 Hz, mide y entrega el audio por partes. */
export async function decodeFile(file: Blob, { write, onSize, onProgress, signal }: DecodeOptions): Promise<DecodedFile> {
  const { blocks, minimumBytes, ...details } = await openFile(file);
  await onSize?.(minimumBytes);

  const analyzer = new Analyzer();
  let frames = 0;
  let resampler: Resampler | null = null;
  let rate = SAMPLE_RATE;
  const emit = (audio: StereoBlock) => {
    if (audio.left.length === 0) return;
    const samples = interleave(audio);
    write(samples);
    analyzer.add(samples);
    frames += audio.left.length;
  };

  for await (const { audio, sampleRate, progress } of blocks) {
    if (signal?.aborted) throw new ImportError('aborted');
    if (sampleRate !== rate) {
      if (resampler) emit(resampler.finish());
      resampler = sampleRate === SAMPLE_RATE ? null : new Resampler(sampleRate);
      rate = sampleRate;
    }
    emit(resampler ? resampler.process(audio) : audio);
    onProgress?.(Math.min(1, progress));
  }
  if (resampler) emit(resampler.finish());
  if (signal?.aborted) throw new ImportError('aborted');
  if (frames === 0) throw new ImportError('corrupt');
  return { ...details, frames, analysis: analyzer.finish() };
}
