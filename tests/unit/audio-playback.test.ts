import { describe, expect, it } from 'vitest';
import { createStereo } from '@/core/audio/pcm';
import { StretchPool } from '@/core/audio/stretch';
import { BlockProducer } from '@/core/playback/blockProducer';
import type { Anchor, AudioBlock, FromWorklet, PlaybackContent, ProducerCommand, ToWorklet } from '@/core/playback/messages';
import { PlaybackQueue, SWITCH_FADE } from '@/core/playback/playbackQueue';
import { PositionTracker } from '@/core/playback/positionTracker';
import { ProjectRenderer } from '@/core/render';
import { updateMaster } from '@/domain/operations';
import type { Project } from '@/domain/project';
import { maxDifference, noise, peakOf, renderProject, stretchModule, toPcm } from '../helpers/audioSignals';
import { memoryPcmReader } from '../helpers/memoryPcm';
import { clipOf, projectOf } from '../helpers/projects';

const QUANTUM = 128;
const FRAMES = 200_000;
const songs: Record<string, Int16Array> = { song: toPcm(noise(FRAMES, 0.4)) };
const project = projectOf(clipOf('a', FRAMES, { sourceId: 'song' }));
const contentOf = (content: Project): PlaybackContent => ({ project: content, sources: [{ id: 'song', frames: FRAMES } as PlaybackContent['sources'][number]], normalizationDb: {} });

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 1));

/** Worker y worklet de verdad, con un reloj de audio simulado. */
function createRig() {
  const anchors: Anchor[] = [];
  const ended: number[] = [];
  const errors: unknown[] = [];
  const heard: number[] = [];
  const sent: AudioBlock[] = [];
  let contextFrame = 0;
  let isStalled = false;
  const held: ToWorklet[] = [];
  const queue: PlaybackQueue = new PlaybackQueue({
    reply: (message: FromWorklet) => queueMicrotask(() => producer.receive(message)),
    onAnchor: (anchor) => anchors.push(anchor),
    onEnded: (epoch) => ended.push(epoch),
  });
  const producer: BlockProducer = new BlockProducer({
    createRenderer: async (content) =>
      new ProjectRenderer({ ...content, openPcm: async (id) => memoryPcmReader(songs[id]!), stretchPool: new StretchPool(stretchModule) }),
    send: (message) => {
      if (message.type === 'block') sent.push(message);
      if (isStalled) held.push(message);
      else queue.receive(message);
    },
    onError: (error) => errors.push(error),
  });
  producer.connect();
  return {
    anchors, ended, errors, heard, sent, producer,
    settle,
    command: (command: ProducerCommand) => producer.command(command),
    run(isRunning: boolean) {
      queue.setRunning(isRunning);
      producer.setRunning(isRunning);
    },
    stall(value: boolean) {
      isStalled = value;
      if (!value) for (const message of held.splice(0)) queue.receive(message);
    },
    /** Avanza el reloj dejando trabajar al worker cada tanto, como en la realidad. */
    async play(frames: number, breatheEvery = 20) {
      for (let i = 0; i < frames / QUANTUM; i += 1) {
        const [left, right] = [new Float32Array(QUANTUM), new Float32Array(QUANTUM)];
        queue.process(left, right, contextFrame);
        contextFrame += QUANTUM;
        heard.push(...left);
        if (i % breatheEvery === 0) await settle();
      }
    },
  };
}

const quanta = (frames: number) => Math.ceil(frames / QUANTUM) * QUANTUM;

describe('reproducción', () => {
  it('suena exactamente lo que se exporta, y avisa al terminar', async () => {
    const rig = createRig();
    rig.command({ type: 'start', epoch: 1, frame: 0, loop: null, content: contentOf(project) });
    await rig.settle();
    rig.run(true);
    await rig.play(FRAMES + 1000);
    const reference = (await renderProject(project, songs)).left;
    expect(maxDifference(reference, Float32Array.from(rig.heard))).toBe(0);
    expect(peakOf(Float32Array.from(rig.heard.slice(FRAMES)))).toBe(0);
    expect(rig.ended).toEqual([1]);
    expect(rig.anchors).toEqual([{ epoch: 1, contextFrame: 0, frame: 0, isRunning: true }]);
    expect(rig.errors).toEqual([]);
  });

  it('sigue de largo por los silencios, y un bucle que empieza en uno lo repite entero', async () => {
    const separated = projectOf(clipOf('a', FRAMES, { sourceId: 'song', end: 40_000 }), clipOf('b', FRAMES, { sourceId: 'song', start: 40_000, end: 80_000, gap: 90_000 }));
    const reference = (await renderProject(separated, songs)).left;
    const rig = createRig();
    rig.command({ type: 'start', epoch: 1, frame: 0, loop: null, content: contentOf(separated) });
    await rig.settle();
    rig.run(true);
    await rig.play(reference.length + 1000);
    expect(maxDifference(reference, Float32Array.from(rig.heard))).toBe(0);
    expect(rig.ended).toEqual([1]);

    const looped = createRig();
    const loop = { start: 100_000, end: 140_000 };
    looped.command({ type: 'start', epoch: 1, frame: loop.start, loop, content: contentOf(separated) });
    await looped.settle();
    looped.run(true);
    await looped.play(100_000);
    const heard = Float32Array.from(looped.heard);
    for (const turn of [0, 1]) expect(maxDifference(reference.slice(130_000, 140_000), heard.slice(turn * 40_000 + 30_000, turn * 40_000 + 40_000))).toBe(0);
    expect(peakOf(heard.slice(1000, 30_000))).toBe(0);
    expect(peakOf(heard.slice(41_000, 70_000))).toBe(0);
    expect(looped.errors).toEqual([]);
  });

  it('no calcula mucho más de lo necesario', async () => {
    const rig = createRig();
    rig.command({ type: 'start', epoch: 1, frame: 0, loop: null, content: contentOf(project) });
    const buffered = () => rig.sent.reduce((sum, block) => sum + block.left.length, 0);
    await rig.settle();
    expect(buffered()).toBeLessThanOrEqual(16_384);
    rig.run(true);
    for (let i = 0; i < 10; i += 1) await rig.settle();
    expect(buffered()).toBeGreaterThanOrEqual(66_150);
    expect(buffered()).toBeLessThan(2 * 44_100);
  });

  it('salta sin mezclar audio viejo', async () => {
    const rig = createRig();
    rig.command({ type: 'start', epoch: 1, frame: 0, loop: null, content: contentOf(project) });
    rig.run(true);
    await rig.settle();
    await rig.play(20_000);
    rig.command({ type: 'start', epoch: 2, frame: 120_000, loop: null });
    await rig.play(20_000);
    const jump = rig.anchors.find(({ epoch }) => epoch === 2)!;
    expect(jump).toMatchObject({ frame: 120_000, isRunning: true });
    const reference = (await renderProject(project, songs)).left;
    const after = Float32Array.from(rig.heard.slice(jump.contextFrame));
    expect(maxDifference(after, reference.slice(120_000), SWITCH_FADE)).toBe(0);
  });

  it('un cambio en vivo entra sin correr la posición ni dejar huecos', async () => {
    const rig = createRig();
    rig.command({ type: 'start', epoch: 1, frame: 0, loop: null, content: contentOf(project) });
    rig.run(true);
    await rig.settle();
    await rig.play(20_000);
    const quieter = updateMaster(project, { gainDb: -6 });
    rig.command({ type: 'update', epoch: 2, loop: null, content: contentOf(quieter) });
    await rig.play(40_000, 60);
    const reference = (await renderProject(project, songs)).left;
    const changed = (await renderProject(quieter, songs)).left;
    // Muestra a muestra: o suena lo de antes, o lo nuevo, en el mismo lugar.
    const start = rig.heard.findIndex((sample, i) => sample !== reference[i]);
    expect(start).toBeGreaterThan(20_000);
    expect(start).toBeLessThan(35_000);
    expect(maxDifference(Float32Array.from(rig.heard), changed, start + SWITCH_FADE, 60_000)).toBe(0);
    expect(rig.anchors).toHaveLength(1);
  });

  it('muchos cambios seguidos no cortan el sonido', async () => {
    const rig = createRig();
    rig.command({ type: 'start', epoch: 1, frame: 0, loop: null, content: contentOf(project) });
    rig.run(true);
    await rig.settle();
    for (let i = 0; i < 100; i += 1) {
      rig.command({ type: 'update', epoch: 2 + i, loop: null, content: contentOf(updateMaster(project, { gainDb: -i / 10 })) });
      await rig.play(735, 3);
    }
    await rig.play(10_000);
    // El primer cambio llega antes de que suene nada: tampoco puede correr la posición.
    expect(rig.anchors).toHaveLength(1);
    const last = (await renderProject(updateMaster(project, { gainDb: -9.9 }), songs)).left;
    expect(maxDifference(Float32Array.from(rig.heard), last, rig.heard.length - 5000, rig.heard.length)).toBe(0);
  });

  it('repite el loop sin huecos', async () => {
    const rig = createRig();
    const loop = { start: 50_000, end: 80_000 };
    rig.command({ type: 'start', epoch: 1, frame: 60_000, loop, content: contentOf(project) });
    rig.run(true);
    await rig.settle();
    await rig.play(quanta(100_000));
    const reference = (await renderProject(project, songs)).left;
    const expected = (i: number) => reference[i < 20_000 ? 60_000 + i : 50_000 + ((i - 20_000) % 30_000)]!;
    const jumps: number[] = [];
    for (let i = SWITCH_FADE; i < 100_000; i += 1) if (rig.heard[i] !== expected(i)) jumps.push((i - 20_000) % 30_000);
    // Solo cambia la costura de cada vuelta.
    expect(Math.max(...jumps)).toBeLessThan(220);
    expect(rig.ended).toEqual([]);
    expect(rig.anchors.map(({ frame }) => frame).slice(1).every((frame) => frame >= 50_000 && frame < 50_000 + QUANTUM)).toBe(true);
  });

  it('sin datos hace silencio y después sigue desde donde estaba', async () => {
    const rig = createRig();
    rig.command({ type: 'start', epoch: 1, frame: 0, loop: null, content: contentOf(project) });
    await rig.settle();
    rig.run(true);
    rig.stall(true);
    await rig.play(30_000);
    rig.stall(false);
    await rig.play(30_000);
    const [, stalled, resumed] = rig.anchors;
    expect(stalled!.isRunning).toBe(false);
    expect(resumed).toMatchObject({ frame: stalled!.frame, isRunning: true });
    const reference = (await renderProject(project, songs)).left;
    expect(maxDifference(Float32Array.from(rig.heard.slice(resumed!.contextFrame)), reference.slice(resumed!.frame), 0, 20_000)).toBe(0);
  });

  it('al frenar baja a cero y descarta lo pendiente', async () => {
    const rig = createRig();
    rig.command({ type: 'start', epoch: 1, frame: 0, loop: null, content: contentOf(project) });
    rig.run(true);
    await rig.settle();
    await rig.play(10_000);
    rig.run(false);
    rig.command({ type: 'start', epoch: 2, frame: 5000, loop: null });
    const from = rig.heard.length;
    await rig.play(5000);
    expect(peakOf(Float32Array.from(rig.heard.slice(from + SWITCH_FADE + QUANTUM)))).toBe(0);
    rig.run(true);
    await rig.play(5000);
    expect(rig.anchors.at(-1)).toMatchObject({ epoch: 2, frame: 5000 });
  });

  it('un error al leer se informa, y se puede volver a empezar', async () => {
    const rig = createRig();
    rig.command({ type: 'start', epoch: 1, frame: 0, loop: null, content: contentOf(projectOf(clipOf('x', 1000))) });
    await rig.settle();
    expect(rig.errors).toHaveLength(1);
    rig.command({ type: 'start', epoch: 2, frame: 0, loop: null, content: contentOf(project) });
    await rig.settle();
    expect(rig.sent.at(-1)!.epoch).toBe(2);
  });
});

const blockOf = (epoch: number): AudioBlock => ({ type: 'block', epoch, frame: 0, ...createStereo(500), isLast: false, since: null });

it('devuelve los bloques que descarta', () => {
  const released: number[] = [];
  const queue = new PlaybackQueue({ reply: (message) => message.type === 'released' && released.push(message.epoch), onAnchor: () => {}, onEnded: () => {} });
  queue.receive(blockOf(2));
  queue.receive(blockOf(1));
  queue.receive(blockOf(3));
  expect(released).toEqual([1, 2]);
});

const anchor = (contextFrame: number, frame: number, isRunning = true, epoch = 1): Anchor => ({ epoch, contextFrame, frame, isRunning });

describe('PositionTracker', () => {
  it('la posición es la de lo que se escucha, no la de lo que se calculó', () => {
    const tracker = new PositionTracker();
    tracker.reset(500, 1);
    expect(tracker.at(9000)).toBe(500);
    tracker.add(anchor(1000, 500));
    expect(tracker.at(900)).toBe(500);
    expect(tracker.at(1100)).toBe(600);
    // La demora informada creció: no retrocede.
    expect(tracker.at(1050)).toBe(600);
    tracker.add(anchor(2000, 100));
    expect(tracker.at(1999)).toBe(1499);
    expect(tracker.at(2010)).toBe(110);
  });

  it('sin datos se queda quieta y de épocas viejas no se entera', () => {
    const tracker = new PositionTracker();
    tracker.reset(0, 5);
    expect(tracker.add(anchor(0, 9999, true, 4))).toBe(false);
    tracker.add(anchor(0, 0, true, 5));
    tracker.add(anchor(1000, 1000, false, 5));
    tracker.add(anchor(3000, 1000, true, 5));
    expect(tracker.at(2500)).toBe(1000);
    expect(tracker.at(3500)).toBe(1500);
  });
});
