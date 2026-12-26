import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioOutputEvents } from '@/core/playback/audioOutput';
import { Player } from '@/core/playback/player';
import { sourceOf } from '../helpers/editor';
import { clipOf, projectOf } from '../helpers/projects';

const output = vi.hoisted(() => ({ events: null as AudioOutputEvents | null, heardFrame: 0 }));

vi.mock('@/core/playback/audioOutput', () => ({
  AudioOutput: class {
    isUsable = true;
    isRunning = true;
    latencyMs = 0;
    constructor(events: AudioOutputEvents) {
      output.events = events;
    }
    get heardFrame() {
      return output.heardFrame;
    }
    open = async () => null;
    resume() {}
    suspend() {}
    setRunning() {}
    relay() {}
    close() {}
  },
}));

const handlers = new Map<string, (() => void) | null>();
let epoch = 0;

beforeEach(() => {
  handlers.clear();
  output.heardFrame = 0;
  vi.stubGlobal('document', { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' });
  vi.stubGlobal('navigator', {
    userAgent: '',
    mediaSession: { metadata: null, playbackState: 'none', setActionHandler: (action: string, handler: (() => void) | null) => handlers.set(action, handler) },
  });
  vi.stubGlobal('MediaMetadata', class { title = ''; });
  vi.stubGlobal('Worker', class {
    postMessage(message: { epoch?: number }) {
      epoch = message.epoch ?? epoch;
    }
    terminate() {}
  });
});

/** Un reproductor sonando desde `frame`. */
async function playing(frame = 0) {
  const player = new Player();
  player.setProject(projectOf(clipOf('a', 100_000)), [sourceOf('src-a', 100_000)], []);
  player.seek(frame);
  await player.play();
  output.events!.onMessage({ type: 'anchor', anchor: { epoch, contextFrame: 0, frame, isRunning: true } });
  expect(player.getState().status).toBe('playing');
  return player;
}

describe('posición', () => {
  it('al avisar que pausó, ya da la posición en la que quedó', async () => {
    const player = await playing();
    output.heardFrame = 40_000;
    const seen: number[] = [];
    player.subscribe(() => seen.push(player.getPosition()));
    player.pause();
    expect(seen).toEqual([40_000]);
    expect(player.getPosition()).toBe(40_000);
  });

  it('al terminar la pieza, vuelve al comienzo antes de avisar', async () => {
    const player = await playing(60_000);
    output.heardFrame = 40_000;
    const seen: number[] = [];
    player.subscribe(() => seen.push(player.getPosition()));
    output.events!.onMessage({ type: 'ended', epoch });
    expect(seen).toEqual([0]);
  });
});

describe('teclas multimedia', () => {
  it('se sueltan al cerrar el reproductor', async () => {
    const player = await playing();
    expect(handlers.get('play')).toBeTypeOf('function');
    player.dispose();
    expect([...handlers]).toEqual([['play', null], ['pause', null]]);
    expect(navigator.mediaSession.metadata).toBeNull();
  });

  it('se ceden mientras suena otro audio de la página y después vuelven', async () => {
    const player = await playing();
    player.setMediaKeys(false);
    expect([...handlers.values()]).toEqual([null, null]);
    expect(navigator.mediaSession.playbackState).toBe('none');
    player.setMediaKeys(true);
    handlers.get('pause')!();
    expect(player.getState().status).toBe('paused');
  });

  it('quien nunca reprodujo no toca las de nadie', () => {
    const player = new Player();
    player.setMediaKeys(false);
    player.dispose();
    expect(handlers.size).toBe(0);
  });
});
