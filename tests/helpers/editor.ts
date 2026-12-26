import { vi } from 'vitest';
import type { Project, Source, SourceAnalysis } from '@/domain/project';
import { EditorController, type PlayerPort, type PlayerStatus } from '@/features/editor/model/EditorController';

export const sourceOf = (id: string, frames: number, name = id): Source => ({
  id,
  name,
  fileName: `${name}.wav`,
  frames,
  format: 'wav',
  originalSampleRate: 44_100,
  originalChannels: 2,
  createdAt: 0,
});

export const analysisOf = (sourceId: string): SourceAnalysis => ({ sourceId, peaksPerSecond: 100, peaks: new Int8Array(), loudnessBlocks: new Float32Array(), peak: 0 });

/** Reproductor sin audio: anota lo que se le pide. */
export function silentPlayer() {
  let position = 0;
  let status: PlayerStatus = 'paused';
  const listeners = new Set<() => void>();
  const setStatus = (next: PlayerStatus) => {
    status = next;
    for (const listener of listeners) listener();
  };
  return {
    setProject: vi.fn<PlayerPort['setProject']>(),
    play: vi.fn<PlayerPort['play']>(async () => setStatus('playing')),
    pause: vi.fn<PlayerPort['pause']>(() => setStatus('paused')),
    seek: vi.fn<PlayerPort['seek']>((frame) => {
      position = frame;
    }),
    setLoop: vi.fn<PlayerPort['setLoop']>(),
    getPosition: () => position,
    getState: () => ({ status }),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setMediaKeys: vi.fn<PlayerPort['setMediaKeys']>(),
    dispose: vi.fn<PlayerPort['dispose']>(),
  };
}

export function editorOf(project: Project) {
  const player = silentPlayer();
  const save = vi.fn<(project: Project) => Promise<void>>(async () => {});
  const saveDraft = vi.fn<(project: Project) => void>();
  const sources = [...new Set(project.clips.map(({ sourceId }) => sourceId))].map((id) => sourceOf(id, 10_000_000));
  const controller = new EditorController({ project, sources, analyses: {}, missing: [], player, save, saveDraft, isFull: () => false });
  return { controller, player, save, saveDraft };
}
