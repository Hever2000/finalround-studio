import { describe, expect, it, vi } from 'vitest';
import { SAMPLE_RATE, secondsToFrames } from '@/domain/project';
import { layoutProject } from '@/domain/timeline';
import { jointKind, visibleJoints } from '@/features/editor/waveform/Joints';
import { clipEnvelope, masterEnvelope } from '@/features/editor/waveform/draw';
import {
  canZoomIn,
  canZoomOut,
  clampView,
  edgeScroll,
  fitView,
  followView,
  panView,
  pinchView,
  rulerTicks,
  SIDE_MARGIN,
  timeToX,
  xToTime,
  zoomView,
  type View,
} from '@/features/editor/waveform/geometry';
import { GestureRecognizer, type GestureTarget } from '@/features/editor/waveform/gestures';
import { projectLevels } from '@/features/waveform/overview';
import { clipLevel, levelBetween } from '@/features/waveform/shape';
import { clipOf, projectOf } from '../helpers/projects';

const bounds = { width: 390, total: secondsToFrames(180) };

describe('vista de la línea de tiempo', () => {
  it('pasar de tiempo a píxeles y volver da el mismo tiempo', () => {
    const view: View = { start: 12_345, framesPerPx: 321.5 };
    expect(xToTime(view, timeToX(view, 987_654))).toBeCloseTo(987_654, 6);
  });

  it('ver todo deja la pieza entera entre los márgenes', () => {
    const view = fitView(bounds);
    expect(timeToX(view, 0)).toBeCloseTo(SIDE_MARGIN);
    expect(timeToX(view, bounds.total)).toBeCloseTo(bounds.width - SIDE_MARGIN);
    expect(canZoomOut(view, bounds)).toBe(false);
  });

  it('acercar no mueve lo que está bajo el dedo', () => {
    const view = fitView(bounds);
    const before = xToTime(view, 200);
    const zoomed = zoomView(view, 4, 200, bounds);
    expect(xToTime(zoomed, 200)).toBeCloseTo(before, 3);
    expect(zoomed.framesPerPx).toBeCloseTo(view.framesPerPx / 4);
  });

  it('frena al acercar y al alejar de más', () => {
    const near = zoomView(fitView(bounds), 1e9, 100, bounds);
    expect(canZoomIn(near)).toBe(false);
    expect(zoomView(near, 1e-9, 100, bounds)).toEqual(fitView(bounds));
  });

  it('no deja salir de la pieza al desplazar', () => {
    const view = zoomView(fitView(bounds), 10, 0, bounds);
    expect(timeToX(panView(view, 1e6, bounds), 0)).toBeCloseTo(SIDE_MARGIN);
    expect(timeToX(panView(view, -1e6, bounds), bounds.total)).toBeCloseTo(bounds.width - SIDE_MARGIN);
  });

  it('devuelve la misma vista si no había nada que corregir', () => {
    const view = zoomView(fitView(bounds), 5, 195, bounds);
    expect(clampView(view, bounds)).toBe(view);
  });

  it('una pieza vacía o de un instante no da valores inválidos', () => {
    for (const total of [0, 1]) {
      const view = fitView({ width: 390, total });
      expect(Number.isFinite(view.start)).toBe(true);
      expect(view.framesPerPx).toBeGreaterThan(0);
    }
  });

  it('al pellizcar, cada dedo sigue sobre el mismo punto de la música', () => {
    const origin = zoomView(fitView(bounds), 4, 195, bounds);
    const next = pinchView(origin, [100, 200], [80, 260], bounds);
    expect(xToTime(next, 80)).toBeCloseTo(xToTime(origin, 100), 3);
    expect(xToTime(next, 260)).toBeCloseTo(xToTime(origin, 200), 3);
  });
});

describe('seguimiento de la reproducción', () => {
  const view = zoomView(fitView(bounds), 10, 0, bounds);

  it('no se mueve hasta que el cursor llega a su lugar', () => {
    expect(followView(view, xToTime(view, 100), bounds, true)).toBe(view);
  });

  it('lo alcanza de a poco y termina fijo', () => {
    const position = xToTime(view, 300);
    let current = view;
    for (let i = 0; i < 60; i += 1) current = followView(current, position, bounds, true);
    expect(timeToX(current, position)).toBeCloseTo(bounds.width * 0.4, 0);
  });

  it('con movimiento reducido pasa de página', () => {
    const position = xToTime(view, bounds.width + 5);
    expect(followView(view, xToTime(view, 300), bounds, false)).toBe(view);
    expect(timeToX(followView(view, position, bounds, false), position)).toBeCloseTo(SIDE_MARGIN);
  });
});

describe('regla', () => {
  it.each([1, 5, 40, 200])('acercando %i veces, los números no se tocan', (factor) => {
    const view = zoomView(fitView(bounds), factor, 100, bounds);
    const labels = rulerTicks(view, bounds).ticks.filter(({ isLabelled }) => isLabelled);
    expect(labels.length).toBeGreaterThan(0);
    for (const [index, tick] of labels.entries()) {
      if (index > 0) expect(timeToX(view, tick.time) - timeToX(view, labels[index - 1]!.time)).toBeGreaterThanOrEqual(64);
    }
  });

  it('en piezas de más de una hora los números tampoco se tocan', () => {
    for (const hours of [1, 1.5, 3, 5]) {
      const long = { width: 390, total: secondsToFrames(hours * 3600) };
      const view = fitView(long);
      const labels = rulerTicks(view, long).ticks.filter(({ isLabelled }) => isLabelled);
      expect(labels.length).toBeGreaterThan(1);
      expect(timeToX(view, labels[1]!.time) - timeToX(view, labels[0]!.time)).toBeGreaterThanOrEqual(64);
    }
  });

  it('empieza en cero y no pasa del final', () => {
    const { ticks } = rulerTicks(fitView(bounds), bounds);
    expect(ticks[0]).toEqual({ time: 0, isLabelled: true });
    expect(ticks.at(-1)!.time).toBeLessThanOrEqual(bounds.total);
  });
});

it('al arrastrar cerca de un borde, la vista avanza hacia ese lado', () => {
  expect(edgeScroll(200, 390)).toBe(0);
  expect(edgeScroll(5, 390)).toBeLessThan(0);
  expect(edgeScroll(388, 390)).toBeGreaterThan(0);
  expect(edgeScroll(500, 390)).toBe(edgeScroll(390, 390));
});

function recognizer() {
  const target = {
    getView: () => ({ start: 0, framesPerPx: 100 }),
    getBounds: () => bounds,
    setView: vi.fn<GestureTarget['setView']>(),
    pan: vi.fn<GestureTarget['pan']>(),
    tap: vi.fn<GestureTarget['tap']>(),
    release: vi.fn<GestureTarget['release']>(),
    dragBlock: vi.fn<GestureTarget['dragBlock']>(),
    dropBlock: vi.fn<GestureTarget['dropBlock']>(),
    cancelBlock: vi.fn<GestureTarget['cancelBlock']>(),
    dragPlayhead: vi.fn<GestureTarget['dragPlayhead']>(),
    dropPlayhead: vi.fn<GestureTarget['dropPlayhead']>(),
  };
  return { target, gestures: new GestureRecognizer(target) };
}

describe('gestos', () => {
  it('un toque con pulso no se confunde con un arrastre', () => {
    const { target, gestures } = recognizer();
    gestures.down(1, 100, false);
    gestures.move(1, 106, 10);
    gestures.up(1, 50);
    expect(target.tap).toHaveBeenCalledWith(100);
    expect(target.pan).not.toHaveBeenCalled();
  });

  it.each([['un dedo', false], ['el mouse', true]])('arrastrar con %s desplaza', (_, isMouse) => {
    const { target, gestures } = recognizer();
    gestures.down(1, 100, isMouse);
    gestures.move(1, 130, 10);
    gestures.move(1, 150, 20);
    gestures.up(1, 25);
    expect(target.pan).toHaveBeenLastCalledWith(20);
    expect(target.release).toHaveBeenCalledOnce();
    expect(target.tap).not.toHaveBeenCalled();
  });

  it('un dedo quieto antes de soltar no da envión', () => {
    const { target, gestures } = recognizer();
    gestures.down(1, 100, false);
    gestures.move(1, 160, 10);
    gestures.up(1, 400);
    expect(target.release).not.toHaveBeenCalled();
  });

  it('después de pellizcar, el dedo que queda no mueve ni toca', () => {
    const { target, gestures } = recognizer();
    gestures.down(1, 100, false);
    gestures.down(2, 200, false);
    gestures.move(2, 260, 10);
    expect(target.setView).toHaveBeenCalledOnce();
    gestures.up(2, 20);
    gestures.move(1, 300, 30);
    gestures.up(1, 40);
    expect(target.pan).not.toHaveBeenCalled();
    expect(target.tap).not.toHaveBeenCalled();
  });
});

describe('niveles de la onda', () => {
  /** 10 picos por segundo: 0, 20, 40, 60, 80, 100. */
  const analysis = { peaksPerSecond: 10, peaks: Int8Array.from([0, 20, 40, 60, 80, 100].flatMap((value) => [-value, value])) };
  const step = SAMPLE_RATE / 10;

  it('una columna que junta varios picos muestra el máximo y el promedio', () => {
    const { peak, body } = levelBetween(analysis, 0, step * 6);
    expect(peak).toBeCloseTo(100 / 127);
    expect(body).toBeCloseTo(50 / 127);
  });

  it('de cerca interpola entre picos vecinos', () => {
    const middle = step * 2;
    expect(levelBetween(analysis, middle - 1, middle + 1).peak).toBeCloseTo(30 / 127, 2);
  });

  it('fuera de la canción no inventa nada', () => {
    expect(levelBetween(analysis, step * 40, step * 50)).toEqual({ peak: 0, body: 0 });
    expect(levelBetween({ peaksPerSecond: 10, peaks: new Int8Array() }, 0, step)).toEqual({ peak: 0, body: 0 });
  });

  it('cada vuelta de un loop se ve igual, también con otra velocidad', () => {
    const clip = { start: step, end: step * 5, speed: 2 };
    const iteration = (step * 4) / 2;
    expect(clipLevel(clip, analysis, iteration + 100, iteration + 5000)).toEqual(clipLevel(clip, analysis, 100, 5000));
  });

  it('en la pieza entera, un fragmento en silencio no se ve y el volumen cambia la altura', () => {
    const flat = { sourceId: 'src-a', peaksPerSecond: 10, peaks: Int8Array.from({ length: 200 }, (_, i) => (i % 2 ? 60 : -60)), loudnessBlocks: new Float32Array(), peak: 0.5 };
    const project = projectOf(clipOf('a', step * 100), clipOf('b', step * 100, { sourceId: 'src-a', muted: true }), clipOf('c', step * 100, { sourceId: 'src-a', gainDb: -6 }));
    const levels = projectLevels(project, { 'src-a': flat }, {}, 30);
    expect(levels[5]!.peak).toBeCloseTo(60 / 127);
    expect(levels[15]!.peak).toBe(0);
    expect(levels[25]!.peak).toBeCloseTo((60 / 127) * 0.501, 2);
  });
});

it('en la pieza entera, un silencio entre fragmentos queda vacío', () => {
  const levels = projectLevels(projectOf(clipOf('a', 10_000, { gap: 10_000 }), clipOf('b', 10_000, { gap: 10_000, muted: true })), {}, {}, 40);
  expect(levels.map((level) => (level ? '#' : '.')).join('')).toBe(`${'.'.repeat(10)}${'#'.repeat(10)}`.repeat(2));
});

describe('volumen dibujado', () => {
  it('los fades y las transiciones van de cero a uno', () => {
    const { items, total } = layoutProject(projectOf(clipOf('a', 10_000, { fadeIn: 1000 }), clipOf('b', 10_000, { crossfade: 2000 })));
    const [first, second] = [items[0]!, items[1]!];
    expect(clipEnvelope(first, 0)).toBe(0);
    expect(clipEnvelope(first, 5000)).toBe(1);
    expect(clipEnvelope(first, first.length)).toBeCloseTo(0);
    // Potencia constante: en el medio, las dos partes suman la energía de una.
    expect(clipEnvelope(first, 9000) ** 2 + clipEnvelope(second, 1000) ** 2).toBeCloseTo(1);
    const project = { ...projectOf(), fadeIn: 0, fadeOut: 4000 };
    expect(masterEnvelope(project, total, total - 2000)).toBeCloseTo(0.5);
  });
});

it('los botones de transición nunca se pisan', () => {
  const layout = layoutProject(projectOf(...['a', 'b', 'c', 'd', 'e'].map((id) => clipOf(id, 44_100))));
  const far = visibleJoints(layout, fitView({ width: 120, total: layout.total }), 120);
  for (const [index, joint] of far.entries()) if (index > 0) expect(joint.x - far[index - 1]!.x).toBeGreaterThanOrEqual(44);
  expect(far.length).toBeLessThan(4);
  expect(visibleJoints(layout, fitView({ width: 800, total: layout.total }), 800)).toHaveLength(4);
});

it('el botón de una unión con silencio queda en el medio del silencio', () => {
  const layout = layoutProject(projectOf(clipOf('a', 100_000, { gap: 5000 }), clipOf('b', 100_000, { gap: 40_000 })));
  expect(visibleJoints(layout, { start: 0, framesPerPx: 1000 }, 390)).toEqual([{ clipId: 'b', number: 1, x: 125, kind: 'silence' }]);
});

it('lo que sobra al estirar hasta el vecino, si no se oye, es un corte', () => {
  expect(jointKind({ gap: 100, crossfadeIn: 0 })).toBe('cut');
  expect(jointKind({ gap: 4410, crossfadeIn: 0 })).toBe('silence');
});
