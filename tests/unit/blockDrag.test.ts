// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setCrossfade, setGap, splitAt } from '@/domain/operations';
import { secondsToFrames, type Project } from '@/domain/project';
import { clipGap, layoutProject } from '@/domain/timeline';
import { dragBlock } from '@/features/editor/model/blockDrag';
import { blockControls, fitView, timeToX, xToTime } from '@/features/editor/waveform/geometry';
import { attachSurfaceInput } from '@/features/editor/waveform/SurfaceInput';
import { runShortcut } from '@/features/editor/useShortcuts';
import { editorOf, sourceOf } from '../helpers/editor';
import { clipOf, projectOf } from '../helpers/projects';

const seconds = secondsToFrames;
const WIDTH = 390;
const starts = (project: Project) => layoutProject(project).items.map(({ start }) => start / 44_100);

/** Una canción de 20 s cortada en el segundo 8, con la segunda parte elegida. */
function cutSong(isReduced = true) {
  vi.stubGlobal('matchMedia', () => ({ matches: isReduced }));
  const editor = editorOf(projectOf(clipOf('a', seconds(20))));
  const { controller } = editor;
  controller.store.setState({ sources: { 'src-a': sourceOf('src-a', seconds(20)) } });
  controller.setWidth(WIDTH);
  controller.seek(seconds(8));
  controller.split();
  return editor;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('arrastrar un fragmento', () => {
  it('después de cortar queda elegida la segunda parte, lista para mover', () => {
    const { controller } = cutSong();
    expect(controller.store.getState().selectedClipId).toBe(controller.project.clips[1]!.id);
    expect(controller.startDrag('move')).toBe(true);
    controller.selectClip(null);
    expect(controller.startDrag('move')).toBe(false);
  });

  it('el gesto entero es un paso, y deshacer lo revierte', () => {
    const { controller } = cutSong();
    const steps = () => controller.store.getState().history.past.length;
    const before = [controller.project, steps()] as const;
    controller.startDrag('move');
    for (const by of [0.5, 1.7, 3]) controller.dragBy(seconds(by), 0);
    controller.commit();
    expect(starts(controller.project)).toEqual([0, 11]);
    expect(steps()).toBe(before[1] + 1);
    controller.undo();
    expect(controller.project).toBe(before[0]);
  });

  it('si el sistema corta el gesto, todo vuelve a como estaba, sin un paso de más', () => {
    const { controller } = cutSong();
    const before = controller.store.getState().history;
    controller.startDrag('end');
    controller.dragBy(-seconds(3), 0);
    controller.cancelDrag();
    expect(controller.store.getState().history).toBe(before);
    expect(controller.store.getState().drag).toBeNull();
  });

  it('cualquier otra acción lo suelta, y lo que siga moviéndose el dedo no cambia nada', () => {
    const { controller } = cutSong();
    controller.startDrag('move');
    controller.dragBy(seconds(2), 0);
    controller.play();
    controller.dragBy(seconds(9), 0);
    expect(starts(controller.project)).toEqual([0, 10]);
    expect(controller.store.getState().drag).toBeNull();
  });

  it('una canción que termina de importarse a mitad del gesto no se pierde al seguir moviendo el dedo', () => {
    const { controller } = cutSong(false);
    controller.startDrag('end');
    controller.dragBy(-seconds(3), 0);
    controller.addSources([sourceOf('s2', seconds(5))], {});
    controller.dragBy(-seconds(4), 0);
    expect(controller.project.clips).toHaveLength(3);
    vi.advanceTimersByTime(300);
    // La vista queda en lo que dura ahora, con la canción nueva.
    expect(controller.view.getState().view).toEqual(fitView({ width: WIDTH, total: seconds(22) }));
  });

  it('deshacer a mitad del gesto se puede rehacer, aunque el dedo siga', () => {
    const { controller } = cutSong(false);
    controller.startDrag('end');
    controller.dragBy(-seconds(3), 0);
    controller.undo();
    const { history } = controller.store.getState();
    controller.dragBy(-seconds(4), 0);
    expect(controller.store.getState().history).toBe(history);
    expect(history.future).toHaveLength(1);
  });

  it('recortar hasta antes del cursor y volver lo deja donde estaba, también si se corta el gesto', () => {
    const { controller, player } = cutSong();
    controller.seek(seconds(19));
    const { frame } = controller.position.getState();
    controller.startDrag('end');
    controller.dragBy(-seconds(5), 0);
    expect(controller.position.getState().frame).toBe(seconds(15));
    controller.dragBy(-seconds(3), 0);
    expect(controller.position.getState().frame).toBe(seconds(17));
    controller.dragBy(0, 0);
    expect(controller.position.getState().frame).toBe(frame);
    controller.dragBy(-seconds(5), 0);
    controller.cancelDrag();
    expect(controller.position.getState().frame).toBe(frame);
    // El reproductor no salta más allá de lo que sabe que dura: primero tiene que saberlo.
    expect(player.seek).toHaveBeenLastCalledWith(frame);
    expect(player.seek.mock.invocationCallOrder.at(-1)).toBeGreaterThan(player.setProject.mock.invocationCallOrder.at(-1)!);

    controller.startDrag('end');
    controller.dragBy(-seconds(5), 0);
    controller.commit();
    expect(controller.position.getState().frame).toBe(seconds(15));
    controller.undo();
    expect(controller.position.getState().frame).toBe(seconds(15));
  });

  it('Escape corta el gesto y no suelta el fragmento', () => {
    const { controller } = cutSong();
    const before = controller.store.getState();
    controller.startDrag('move');
    controller.dragBy(seconds(3), 0);
    expect(runShortcut(controller, { key: 'Escape', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false })).toBe(true);
    controller.dragBy(seconds(4), 0);
    controller.commit();
    expect(controller.store.getState()).toMatchObject({ history: before.history, selectedClipId: before.selectedClipId, drag: null });
  });

  it('con la pieza entera a la vista, la escala no cambia hasta soltar', () => {
    const { controller } = cutSong();
    const { view } = controller.view.getState();
    for (const [part, by] of [['move', 4], ['end', -6]] as const) {
      const initial = controller.view.getState().view;
      controller.startDrag(part);
      controller.dragBy(seconds(by), 0);
      expect(controller.view.getState().view).toEqual(initial);
      controller.commit();
      expect(controller.view.getState().view).toEqual(fitView({ width: WIDTH, total: controller.total }));
    }
    expect(controller.view.getState().view).not.toEqual(view);
  });

  it('al recortar un borde, los demás quedan donde estaban y el silencio se ve al arrastrar', () => {
    const { controller } = cutSong();
    controller.startDrag('start');
    controller.dragBy(seconds(3), 0);
    expect(starts(controller.project)).toEqual([0, 11]);
    expect(controller.total).toBe(seconds(20));
    // Volver con el dedo lo deja como estaba.
    controller.dragBy(0, 0);
    expect(clipGap(controller.project.clips[1]!)).toBe(0);
    controller.dragBy(seconds(2), 0);
    controller.commit();
    controller.selectClip(controller.project.clips[0]!.id);
    controller.startDrag('end');
    controller.dragBy(-seconds(1), 0);
    controller.commit();
    expect(starts(controller.project)).toEqual([0, 10]);
    expect(clipGap(controller.project.clips[1]!)).toBe(seconds(3));
  });

  it('al soltar, la vista se acomoda de a poco a lo que dura la pieza', () => {
    const { controller } = cutSong(false);
    const { view } = controller.view.getState();
    controller.startDrag('end');
    controller.dragBy(-seconds(3), 0);
    controller.commit();
    expect(controller.store.getState().drag).toBeNull();
    vi.advanceTimersByTime(60);
    const fitted = fitView({ width: WIDTH, total: seconds(17) });
    const { framesPerPx } = controller.view.getState().view;
    expect(framesPerPx).toBeLessThan(view.framesPerPx);
    expect(framesPerPx).toBeGreaterThan(fitted.framesPerPx);
    vi.advanceTimersByTime(300);
    expect(controller.view.getState().view).toEqual(fitted);
  });

  it('lo recortado se puede recuperar, hasta los límites de la canción', () => {
    const { controller } = cutSong();
    controller.removeClip(controller.project.clips[0]!.id);
    controller.selectClip(controller.project.clips[0]!.id);
    controller.nudgeBlock('move', seconds(12));
    controller.startDrag('start');
    controller.dragBy(-seconds(30), 0);
    controller.commit();
    expect(controller.project.clips[0]).toMatchObject({ start: 0, end: seconds(20) });
    controller.startDrag('end');
    controller.dragBy(seconds(5), 0);
    controller.commit();
    expect(controller.project.clips[0]!.end).toBe(seconds(20));
  });

  it('con otra velocidad o repetido, el borde sigue al dedo', () => {
    const project = projectOf(clipOf('a', seconds(10), { speed: 0.5, repeat: 2 }));
    const step = { clipId: 'a', sourceFrames: seconds(10) };
    expect(layoutProject(dragBlock(project, { ...step, part: 'end', by: -seconds(8) })).total).toBe(seconds(32));
    const [item] = layoutProject(dragBlock(project, { ...step, part: 'start', by: seconds(8) })).items;
    expect([item!.start, item!.end]).toEqual([seconds(8), seconds(40)]);
  });

  it('cerca del anterior se pega, pero deja abrir un silencio chico a propósito', () => {
    const base = projectOf(clipOf('a', seconds(10)), clipOf('b', seconds(10)));
    const gapAfter = (project: Project, by: number) => clipGap(dragBlock(project, { clipId: 'b', part: 'move', by, snap: 1000, sourceFrames: seconds(10) }).clips[1]!);
    expect(gapAfter(setGap(base, 'b', 20_000), -19_200)).toBe(0);
    expect(gapAfter(setGap(base, 'b', 20_000), -18_000)).toBe(2000);
    expect(gapAfter(setGap(base, 'b', 600), 300)).toBe(900);
    expect(gapAfter(base, 900)).toBe(0);
    expect(gapAfter(base, 1100)).toBe(1100);
    expect(dragBlock(setCrossfade(base, 'b', 9000), { clipId: 'b', part: 'move', by: 9500, snap: 1000, sourceFrames: 1 }).clips[1]).toMatchObject({ crossfade: 0 });
  });

  it('las flechas del teclado hacen lo mismo, un paso por tecla', () => {
    const { controller } = cutSong();
    controller.nudgeBlock('move', seconds(1));
    controller.nudgeBlock('end', -seconds(0.1));
    controller.nudgeBlock('start', seconds(0.1));
    expect(starts(controller.project)).toEqual([0, 9.1]);
    expect(controller.total).toBe(seconds(20.9));
    controller.undo();
    expect(starts(controller.project)).toEqual([0, 9]);
  });

  it('eliminar un fragmento separado deja el cursor en la misma música', () => {
    const { controller } = editorOf(projectOf(clipOf('a', seconds(5)), clipOf('b', seconds(5), { gap: seconds(2) }), clipOf('c', seconds(5))));
    controller.seek(seconds(14));
    controller.removeClip('b');
    expect(controller.position.getState().frame).toBe(seconds(7));
  });

  it('eliminar un fragmento con fundido cruzado deja el cursor en la misma música', () => {
    const [a, b, c] = [clipOf('a', seconds(10)), clipOf('b', seconds(10), { crossfade: seconds(2) }), clipOf('c', seconds(10), { crossfade: seconds(3) })];
    const after = (second: number) => {
      const { controller } = editorOf(projectOf(a, b, c));
      controller.seek(seconds(second));
      controller.removeClip('b');
      return controller.position.getState().frame / 44_100;
    };
    // «c» empezaba en 15 y pasa a 7.
    expect(after(20)).toBe(12);
    // Al final sigue al final, y lo que está antes no se mueve.
    expect(after(25)).toBe(17);
    expect(after(5)).toBe(5);
    expect(after(8.5)).toBe(8.5);
    expect(after(12)).toBe(8);
  });

  it('en un silencio, una herramienta no tiene sobre qué actuar', () => {
    const { controller } = editorOf(splitAt(projectOf(clipOf('a', seconds(5), { gap: seconds(3) })), seconds(5)));
    controller.seek(seconds(1));
    expect(controller.openPanel('volume')).toBe(false);
    expect(controller.store.getState().panel).toBeNull();
  });
});

it('una canción que había perdido su audio lo recupera sin agregarse de nuevo', () => {
  const { controller, player } = editorOf(projectOf(clipOf('a', seconds(5))));
  controller.store.setState({ missing: ['src-a'] });
  const [song, other] = [sourceOf('src-a', seconds(5), 'Tango'), sourceOf('s2', seconds(5), 'Vals')];
  player.setProject.mockClear();
  expect(controller.addSources([song], {})).toEqual([song]);
  expect(controller.store.getState().missing).toEqual([]);
  expect(controller.project.clips).toHaveLength(1);
  expect(player.setProject).toHaveBeenCalled();
  expect(controller.addSources([song, other], {})).toEqual([]);
  expect(controller.project.clips).toHaveLength(3);
  controller.undo();
  expect(controller.project.clips).toHaveLength(1);
});

describe('controles sobre la onda', () => {
  it('nunca se pisan, miden al menos 44 px y quedan dentro de la pantalla', () => {
    for (const width of [320, 390, 844, 1440]) {
      for (let left = -500; left < width; left += 7) {
        for (const length of [1, 6, 30, 50, 90, 130, 400, 3000]) {
          const right = left + length;
          const controls = blockControls(left, right, width);
          if (right <= 0) {
            expect(controls).toBeNull();
            continue;
          }
          const { start, end, grip } = controls!;
          const zones = [start && [start.left, start.left + 44], [grip.left, grip.left + grip.width], end && [end.left, end.left + 44]].filter((zone): zone is number[] => zone !== null);
          const message = JSON.stringify({ width, left, right });
          expect(grip.width, message).toBeGreaterThanOrEqual(44);
          for (const [index, [from, to]] of zones.entries()) {
            expect(from, message).toBeGreaterThanOrEqual(index === 0 ? 0 : zones[index - 1]![1]!);
            expect(to, message).toBeLessThanOrEqual(width);
          }
          expect(start !== null, message).toBe(left >= 0);
          expect(end !== null, message).toBe(right <= width);
        }
      }
    }
  });

  it('en un fragmento cómodo, cada tirador está en su borde y la pestaña en el medio', () => {
    expect(blockControls(100, 300, 390)).toEqual({ start: { left: 78, knob: 100 }, end: { left: 278, knob: 300 }, grip: { left: 168, width: 64 } });
  });
});

function send(target: Element, type: string, id: number, x: number, pointerType = 'touch'): void {
  const event = new MouseEvent(type, { bubbles: true, clientX: x, button: 0 });
  Object.defineProperties(event, { pointerId: { value: id }, pointerType: { value: pointerType } });
  target.dispatchEvent(event);
}

function surfaceOf() {
  const editor = cutSong();
  const surface = document.createElement('div');
  surface.setPointerCapture = () => {};
  surface.innerHTML = '<div data-part="move"><b></b></div>';
  const grip = surface.querySelector('b')!;
  attachSurfaceInput(surface, editor.controller);
  return { ...editor, surface, grip };
}

describe('gestos sobre un fragmento', () => {
  it('arrastrar la pestaña corre el fragmento lo mismo que el dedo', () => {
    const { controller, grip, surface } = surfaceOf();
    const { framesPerPx } = controller.view.getState().view;
    send(grip, 'pointerdown', 1, 250);
    send(surface, 'pointermove', 1, 280);
    send(surface, 'pointerup', 1, 280);
    expect(clipGap(controller.project.clips[1]!)).toBe(Math.round(30 * framesPerPx));
  });

  it('tocar la pestaña sin arrastrar mueve el cursor, como en el resto de la onda', () => {
    const { controller, grip, surface } = surfaceOf();
    const { project } = controller;
    const { view } = controller.view.getState();
    send(grip, 'pointerdown', 1, 250);
    send(surface, 'pointermove', 1, 253);
    send(surface, 'pointerup', 1, 253);
    expect(controller.project).toBe(project);
    expect(controller.position.getState().frame).toBe(Math.round(xToTime(view, 250)));
  });

  it('dos dedos pellizcan aunque uno caiga en la pestaña', () => {
    const { controller, grip, surface } = surfaceOf();
    const { project } = controller;
    const { framesPerPx } = controller.view.getState().view;
    send(grip, 'pointerdown', 1, 250);
    send(surface, 'pointerdown', 2, 150);
    send(surface, 'pointermove', 1, 330);
    send(surface, 'pointerup', 1, 330);
    send(surface, 'pointerup', 2, 150);
    expect(controller.project).toBe(project);
    expect(controller.view.getState().view.framesPerPx).toBeLessThan(framesPerPx);
  });

  it('mientras se arrastra, otro dedo no mueve la vista', () => {
    const { controller, grip, surface } = surfaceOf();
    send(grip, 'pointerdown', 1, 200);
    send(surface, 'pointermove', 1, 240);
    const { view } = controller.view.getState();
    send(surface, 'pointerdown', 2, 100);
    send(surface, 'pointermove', 2, 180);
    expect(controller.view.getState().view).toBe(view);
    send(surface, 'pointercancel', 1, 240);
    expect(clipGap(controller.project.clips[1]!)).toBe(0);
  });

  it('cerca del borde de la pantalla, sigue avanzando con el dedo quieto', () => {
    const { controller, grip, surface } = surfaceOf();
    controller.setView({ start: 0, framesPerPx: controller.view.getState().view.framesPerPx / 4 });
    send(grip, 'pointerdown', 1, 340);
    send(surface, 'pointermove', 1, 380);
    const before = clipGap(controller.project.clips[1]!);
    vi.advanceTimersByTime(500);
    expect(clipGap(controller.project.clips[1]!)).toBeGreaterThan(before + seconds(1));
    send(surface, 'pointerup', 1, 380);
  });
});

/** Con el cursor en el segundo 8, donde también está el comienzo del fragmento elegido. */
function withPlayhead() {
  const editor = surfaceOf();
  const { controller } = editor;
  return { ...editor, lineX: () => timeToX(controller.view.getState().view, controller.position.getState().frame) };
}

describe('gestos sobre el cursor', () => {
  it('sigue al dedo desde donde se lo agarró, sin saltar', () => {
    const { controller, surface, lineX } = withPlayhead();
    const x = lineX();
    const { selectedClipId } = controller.store.getState();
    send(surface, 'pointerdown', 1, x + 18);
    send(surface, 'pointermove', 1, x + 48);
    expect(controller.store.getState().isScrubbing).toBe(true);
    expect(lineX()).toBeCloseTo(x + 30, 1);
    send(surface, 'pointermove', 1, x - 40);
    send(surface, 'pointerup', 1, x - 40);
    expect(lineX()).toBeCloseTo(x - 58, 1);
    expect(controller.store.getState()).toMatchObject({ isScrubbing: false, selectedClipId });
  });

  it('tocarlo sin mover es tocar la onda', () => {
    const { controller, surface, lineX } = withPlayhead();
    const { view } = controller.view.getState();
    const x = lineX() - 15;
    send(surface, 'pointerdown', 1, x);
    send(surface, 'pointermove', 1, x + 4);
    send(surface, 'pointerup', 1, x + 4);
    expect(controller.position.getState().frame).toBe(Math.round(xToTime(view, x)));
    expect(controller.store.getState().selectedClipId).toBe(controller.project.clips[0]!.id);
  });

  it('un control del fragmento le gana', () => {
    const { controller, grip, surface, lineX } = withPlayhead();
    const x = lineX();
    const { frame } = controller.position.getState();
    send(grip, 'pointerdown', 1, x);
    send(surface, 'pointermove', 1, x + 30);
    send(surface, 'pointerup', 1, x + 30);
    expect(controller.position.getState().frame).toBe(frame);
    expect(clipGap(controller.project.clips[1]!)).toBeGreaterThan(0);
  });

  it('con el mouse hay que acertar más, y lejos de la línea se desplaza la vista', () => {
    const { controller, surface, lineX } = withPlayhead();
    controller.zoom(4);
    const { view } = controller.view.getState();
    const { frame } = controller.position.getState();
    const x = lineX();
    send(surface, 'pointerdown', 1, x + 12, 'mouse');
    send(surface, 'pointermove', 1, x - 30, 'mouse');
    expect(surface.style.cursor).toBe('grabbing');
    send(surface, 'pointerup', 1, x - 30, 'mouse');
    expect(controller.position.getState().frame).toBe(frame);
    expect(controller.view.getState().view.start).toBeGreaterThan(view.start);

    send(surface, 'pointermove', 1, lineX() + 5, 'mouse');
    expect(surface.style.cursor).toBe('ew-resize');
    send(surface, 'pointermove', 1, lineX() + 20, 'mouse');
    expect(surface.style.cursor).toBe('');
  });

  it('un segundo dedo lo deja donde está y empieza a pellizcar', () => {
    const { controller, surface, lineX } = withPlayhead();
    const x = lineX();
    send(surface, 'pointerdown', 1, x);
    send(surface, 'pointermove', 1, x + 40);
    const { frame } = controller.position.getState();
    const { framesPerPx } = controller.view.getState().view;
    send(surface, 'pointerdown', 2, x + 100);
    expect(controller.store.getState().isScrubbing).toBe(false);
    send(surface, 'pointermove', 2, x + 180);
    send(surface, 'pointerup', 2, x + 180);
    send(surface, 'pointerup', 1, x + 40);
    expect(controller.position.getState().frame).toBe(frame);
    expect(controller.view.getState().view.framesPerPx).toBeLessThan(framesPerPx);
  });

  it('si el sistema corta el gesto, queda donde lo dejó', () => {
    const { controller, player, surface, lineX } = withPlayhead();
    const x = lineX();
    send(surface, 'pointerdown', 1, x);
    send(surface, 'pointermove', 1, x + 40);
    const { frame } = controller.position.getState();
    send(surface, 'pointercancel', 1, x + 40);
    expect(controller.store.getState().isScrubbing).toBe(false);
    expect(player.seek).toHaveBeenLastCalledWith(frame);
    expect(controller.position.getState().frame).toBe(frame);
  });

  it('cerca del borde de la pantalla, sigue avanzando con el dedo quieto y frena en el final', () => {
    const { controller, surface, lineX } = withPlayhead();
    controller.zoom(4);
    const x = lineX();
    send(surface, 'pointerdown', 1, x);
    send(surface, 'pointermove', 1, 380);
    const { frame } = controller.position.getState();
    vi.advanceTimersByTime(300);
    expect(controller.position.getState().frame).toBeGreaterThan(frame + seconds(1));
    expect(lineX()).toBeCloseTo(380, 0);
    vi.advanceTimersByTime(5000);
    expect(controller.position.getState().frame).toBe(controller.total);
    send(surface, 'pointerup', 1, 380);
  });
});
