import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioOutputEvents } from '@/core/playback/audioOutput';
import { Player } from '@/core/playback/player';
import { sourceOf } from '../helpers/editor';
import { clipOf, projectOf } from '../helpers/projects';

const output = vi.hoisted(() => ({
  events: null as AudioOutputEvents | null,
  heardFrame: 0,
  created: 0,
  closed: 0,
  isRunning: true,
  clock: (): number => 0,
  open: async (): Promise<null> => null,
}));

vi.mock('@/core/playback/audioOutput', () => ({
  AudioOutput: class {
    isUsable = true;
    latencyMs = 0;
    constructor(events: AudioOutputEvents) {
      output.events = events;
      output.created += 1;
    }
    get isRunning() {
      return output.isRunning;
    }
    get clock() {
      return output.clock();
    }
    get heardFrame() {
      return output.heardFrame;
    }
    open = () => output.open();
    resume() {}
    suspend() {}
    setRunning() {}
    relay() {}
    close() {
      output.closed += 1;
    }
  },
}));

const handlers = new Map<string, (() => void) | null>();
let epoch = 0;

beforeEach(() => {
  handlers.clear();
  Object.assign(output, { heardFrame: 0, created: 0, closed: 0, isRunning: true, clock: () => 0, open: async () => null });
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

const now = () => performance.now() / 1000;
const ready = () => {
  const player = new Player();
  player.setProject(projectOf(clipOf('a', 100_000)), [sourceOf('src-a', 100_000)], []);
  return player;
};
/** Llegó el primer bloque al hilo de audio. */
const sound = () => output.events!.onMessage({ type: 'anchor', anchor: { epoch, contextFrame: 0, frame: 0, isRunning: true } });

describe('una salida que no arranca', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['queda interrumpida', false],
    ['dice que anda, pero su reloj no avanza', true],
  ])('si %s, lo avisa, y el próximo toque abre otra', async (_name, isRunning) => {
    output.isRunning = isRunning;
    const player = ready();
    await player.play();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(player.getState()).toMatchObject({ status: 'error', error: 'failed' });
    expect(output).toMatchObject({ created: 1, closed: 1 });

    Object.assign(output, { isRunning: true, clock: now });
    await player.play();
    expect(output.created).toBe(2);
    sound();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(player.getState()).toMatchObject({ status: 'playing', error: null });
    player.dispose();
  });

  it('una primera carga lenta no es una falla', async () => {
    const load = { finish: (): void => undefined };
    output.open = () => new Promise((resolve) => (load.finish = () => resolve(null)));
    // Algunos navegadores no arrancan el reloj hasta que hay algo conectado.
    output.isRunning = false;
    const player = ready();
    const attempt = player.play();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(player.getState().status).toBe('loading');
    load.finish();
    await attempt;
    const from = now();
    Object.assign(output, { isRunning: true, clock: () => now() - from });
    // El reloj avanza, pero el primer bloque tarda.
    await vi.advanceTimersByTimeAsync(20_000);
    expect(player.getState().status).toBe('loading');
    sound();
    expect(player.getState().status).toBe('playing');
    expect(output.closed).toBe(0);
    player.dispose();
  });

  it('si anda al principio y el reloj se frena antes de sonar, también lo avisa', async () => {
    const from = now();
    output.clock = () => Math.min(from + 5, now());
    const player = ready();
    await player.play();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(player.getState().status).toBe('error');
  });

  it('pausar antes de que se cumpla el plazo no termina en un error', async () => {
    output.isRunning = false;
    const player = ready();
    await player.play();
    player.pause();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(player.getState().status).toBe('paused');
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
