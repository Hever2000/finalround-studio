// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { updateClip } from '@/domain/operations';
import { secondsToFrames } from '@/domain/project';
import { Autosave, type SaveStatus } from '@/features/editor/model/autosave';
import { FRAGMENT_TOOLS, GENERAL_TOOLS, moreFragmentTools, toolbarTools } from '@/features/editor/tools/toolList';
import { runShortcut } from '@/features/editor/useShortcuts';
import { formatBytes } from '@/features/projects/formatBytes';
import { relativeDate } from '@/features/projects/relativeDate';
import { analysisOf, editorOf, sourceOf } from '../helpers/editor';
import { clipOf, projectOf } from '../helpers/projects';

const seconds = secondsToFrames;
const press = (key: string, modifiers: Partial<Pick<KeyboardEvent, 'ctrlKey' | 'shiftKey'>> = {}) => ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...modifiers });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('historial del editor', () => {
  it('arrastrar un control es un solo paso', () => {
    const { controller } = editorOf(projectOf(clipOf('a', seconds(10))));
    for (const speed of [1.1, 1.2, 1.3]) controller.preview((project) => updateClip(project, 'a', { speed }));
    controller.commit();
    expect(controller.project.clips[0]!.speed).toBe(1.3);
    expect(controller.undo()).toBe(true);
    expect(controller.project.clips[0]!.speed).toBe(1);
    expect(controller.undo()).toBe(false);
    controller.redo();
    expect(controller.project.clips[0]!.speed).toBe(1.3);
  });

  it('volver al valor inicial sin soltar no deja un paso vacío', () => {
    const { controller } = editorOf(projectOf(clipOf('a', seconds(10))));
    for (const gainDb of [3, 0]) controller.preview((project) => updateClip(project, 'a', { gainDb }));
    controller.commit();
    expect(controller.store.getState().history.past).toHaveLength(0);
  });

  it('si el sistema corta el gesto, vuelve el valor de antes y el próximo control no lo pisa', () => {
    const { controller } = editorOf(projectOf(clipOf('a', seconds(10))));
    controller.edit((project) => updateClip(project, 'a', { semitones: 2 }));
    controller.undo();
    const { history } = controller.store.getState();
    controller.preview((project) => updateClip(project, 'a', { speed: 1.5 }));
    controller.cancelPreview();
    // Lo que se podía rehacer sigue ahí.
    expect(controller.store.getState().history).toBe(history);
    controller.edit((project) => updateClip(project, 'a', { gainDb: 3 }));
    controller.preview((project) => updateClip(project, 'a', { speed: 1.2 }));
    controller.commit();
    expect(controller.project.clips[0]).toMatchObject({ gainDb: 3, speed: 1.2 });
  });

  it('un cambio sin efecto no guarda ni suma pasos', () => {
    const { controller, save } = editorOf(projectOf(clipOf('a', seconds(10))));
    expect(controller.edit((project) => updateClip(project, 'a', { speed: 1 }))).toBe(false);
    vi.advanceTimersByTime(5000);
    expect(save).not.toHaveBeenCalled();
  });
});

describe('edición', () => {
  it('cortar deja elegida la parte que empieza en el cursor', () => {
    const { controller } = editorOf(projectOf(clipOf('a', seconds(10))));
    controller.seek(seconds(4));
    expect(controller.split()).toBe(true);
    const [, right] = controller.project.clips;
    expect(controller.store.getState().selectedClipId).toBe(right!.id);
    expect(right!.start).toBe(seconds(4));
    expect(controller.split()).toBe(false);
  });

  it('la primera canción le da nombre al proyecto, salvo que ya tenga uno', () => {
    const unnamed = editorOf({ ...projectOf(), name: 'Proyecto nuevo' }).controller;
    unnamed.addSources([sourceOf('s1', seconds(5), 'Cumparsita')], { s1: analysisOf('s1') });
    unnamed.addSources([sourceOf('s2', seconds(5), 'Otra')], { s2: analysisOf('s2') });
    expect(unnamed.project.name).toBe('Cumparsita');
    expect(unnamed.project.clips).toHaveLength(2);

    const named = editorOf({ ...projectOf(), name: 'Gala 2026' }).controller;
    named.addSources([sourceOf('s1', seconds(5), 'Cumparsita')], { s1: analysisOf('s1') });
    expect(named.project.name).toBe('Gala 2026');
  });

  it('eliminar un fragmento anterior deja el cursor en la misma música', () => {
    const { controller } = editorOf(projectOf(clipOf('a', seconds(10)), clipOf('b', seconds(10))));
    controller.seek(seconds(12));
    controller.removeClip('a');
    expect(controller.position.getState().frame).toBe(seconds(2));
  });

  it('un panel se cierra si deshacer borra el fragmento que ajustaba', () => {
    const { controller } = editorOf(projectOf(clipOf('a', seconds(10))));
    controller.selectClip('a');
    controller.duplicateSelected();
    controller.openPanel('speed');
    controller.undo();
    expect(controller.store.getState()).toMatchObject({ panel: null, selectedClipId: null });
  });

  it('sin nada elegido, una herramienta toma el fragmento del cursor', () => {
    const { controller } = editorOf(projectOf(clipOf('a', seconds(10)), clipOf('b', seconds(10))));
    controller.seek(seconds(15));
    controller.openPanel('volume');
    expect(controller.store.getState()).toMatchObject({ panel: 'volume', selectedClipId: 'b' });
  });

  it('quedarse con un fragmento es un paso, y el cursor sigue en la misma música', () => {
    const { controller } = editorOf(projectOf(clipOf('a', seconds(10)), clipOf('b', seconds(6), { gap: seconds(2) }), clipOf('c', seconds(4))));
    controller.selectClip('b');
    controller.seek(seconds(15));
    controller.keepClip('b');
    expect(controller.total).toBe(seconds(6));
    expect(controller.position.getState().frame).toBe(seconds(3));
    expect(controller.store.getState().selectedClipId).toBe('b');
    controller.undo();
    expect(controller.project.clips).toHaveLength(3);
    expect(controller.undo()).toBe(false);
    controller.seek(seconds(20));
    controller.keepClip('b');
    expect(controller.position.getState().frame).toBe(0);
  });
});

const three = () => editorOf(projectOf(clipOf('a', seconds(4)), clipOf('b', seconds(4), { gap: seconds(1) }), clipOf('c', seconds(4))));

describe('bucle', () => {
  it('con un fragmento elegido repite ese, y tocar otro no lo cambia', () => {
    const { controller, player } = three();
    controller.selectClip('b');
    controller.startLoop();
    expect(player.setLoop).toHaveBeenLastCalledWith({ start: seconds(5), end: seconds(9) });
    controller.selectClip('c');
    controller.selectClip(null);
    expect(player.setLoop).toHaveBeenCalledOnce();
    controller.stopLoop();
    expect(player.setLoop).toHaveBeenLastCalledWith(null);
    controller.startLoop();
    expect(player.setLoop).toHaveBeenLastCalledWith({ start: 0, end: seconds(13) });
  });

  it('sigue al fragmento si se recorta o se corre', () => {
    const { controller, player } = three();
    controller.selectClip('b');
    controller.startLoop();
    controller.nudgeBlock('start', seconds(1));
    expect(player.setLoop).toHaveBeenLastCalledWith({ start: seconds(6), end: seconds(9) });
    controller.nudgeBlock('move', seconds(1));
    expect(player.setLoop).toHaveBeenLastCalledWith({ start: seconds(7), end: seconds(10) });
  });

  it('se apaga si el fragmento desaparece', () => {
    const { controller, player } = three();
    controller.selectClip('b');
    controller.startLoop();
    controller.removeClip('b');
    expect(controller.store.getState().loop).toBeNull();
    expect(player.setLoop).toHaveBeenLastCalledWith(null);

    controller.undo();
    controller.selectClip('c');
    controller.duplicateSelected();
    controller.startLoop();
    controller.undo();
    expect(controller.store.getState().loop).toBeNull();
  });

  it('con el cursor afuera, reproducir empieza en el fragmento', () => {
    const { controller, player } = three();
    controller.selectClip('b');
    controller.startLoop();
    controller.seek(seconds(1));
    controller.play();
    expect(player.seek).toHaveBeenLastCalledWith(seconds(5));
  });
});

describe('escuchar desde un punto', () => {
  it('apaga el bucle si no lo deja llegar, y lo dice', () => {
    const { controller, player } = three();
    controller.selectClip('b');
    controller.startLoop();
    expect(controller.playFrom(seconds(6), seconds(7))).toBe(false);
    expect(controller.store.getState().loop).not.toBeNull();
    // Desde adentro, pero hasta después de su final.
    expect(controller.playFrom(seconds(6), seconds(9))).toBe(true);
    expect(controller.store.getState().loop).toBeNull();

    controller.startLoop();
    expect(controller.playFrom(seconds(1), seconds(5))).toBe(true);
    expect(player.seek).toHaveBeenLastCalledWith(seconds(1));

    controller.selectClip(null);
    controller.startLoop();
    expect(controller.playFrom(-5, seconds(13))).toBe(false);
  });
});

describe('arrastrar el cursor', () => {
  it('salta una sola vez, al soltar, y no es un cambio del proyecto', () => {
    const { controller, player, save } = editorOf(projectOf(clipOf('a', seconds(10)), clipOf('b', seconds(10))));
    controller.selectClip('a');
    const { history } = controller.store.getState();
    controller.startScrub();
    for (const second of [1, 5, 12, 99]) controller.scrubTo(seconds(second));
    expect(controller.position.getState().frame).toBe(seconds(20));
    controller.scrubTo(-5);
    expect(controller.position.getState().frame).toBe(0);
    controller.scrubTo(seconds(13));
    expect(player.seek).not.toHaveBeenCalled();
    controller.endScrub();
    expect(player.seek.mock.calls).toEqual([[seconds(13)]]);
    expect(player.play).not.toHaveBeenCalled();
    expect(controller.store.getState()).toMatchObject({ selectedClipId: 'a', isScrubbing: false });
    expect(controller.store.getState().history).toBe(history);
    vi.advanceTimersByTime(2000);
    expect(save).not.toHaveBeenCalled();
  });

  it('si estaba sonando pausa, y al soltar sigue desde ahí', () => {
    const { controller, player } = editorOf(projectOf(clipOf('a', seconds(10))));
    controller.play();
    controller.startScrub();
    expect(controller.store.getState().status).toBe('paused');
    controller.scrubTo(seconds(7));
    // Lo que informe el reproductor mientras tanto no mueve la línea.
    player.pause();
    vi.advanceTimersByTime(100);
    expect(controller.position.getState().frame).toBe(seconds(7));
    controller.endScrub();
    expect(controller.store.getState().status).toBe('playing');
    vi.advanceTimersByTime(100);
    expect(controller.position.getState().frame).toBe(seconds(7));

    // En el final no queda nada para reproducir.
    controller.startScrub();
    controller.scrubTo(seconds(10));
    controller.endScrub();
    expect(controller.store.getState().status).toBe('paused');
    expect(controller.position.getState().frame).toBe(seconds(10));
  });

  it('con un fragmento en bucle, soltar afuera sigue desde ahí', () => {
    const { controller, player } = editorOf(projectOf(clipOf('a', seconds(5)), clipOf('b', seconds(5)), clipOf('c', seconds(5))));
    controller.selectClip('b');
    controller.startLoop();
    controller.play();
    controller.startScrub();
    controller.scrubTo(seconds(2));
    controller.endScrub();
    expect(player.seek).toHaveBeenLastCalledWith(seconds(2));
    expect(controller.store.getState()).toMatchObject({ status: 'playing', loop: { clipId: 'b' } });
  });

  it('cualquier otra acción lo suelta donde está', () => {
    const { controller, player } = editorOf(projectOf(clipOf('a', seconds(10))));
    controller.startScrub();
    controller.scrubTo(seconds(4));
    expect(controller.split()).toBe(true);
    controller.scrubTo(seconds(9));
    expect(controller.position.getState().frame).toBe(seconds(4));
    expect(player.seek).toHaveBeenLastCalledWith(seconds(4));
  });

  it('salir en el medio no vuelve a reproducir', () => {
    const { controller, player } = editorOf(projectOf(clipOf('a', seconds(10))));
    controller.play();
    controller.startScrub();
    player.play.mockClear();
    void controller.dispose();
    expect(player.play).not.toHaveBeenCalled();
  });
});

describe('reproducción', () => {
  it('al pausar, el cursor ya está donde quedó', () => {
    const { controller, player } = editorOf(projectOf(clipOf('a', seconds(10))));
    controller.play();
    player.seek(seconds(3));
    controller.pause();
    expect(controller.position.getState().frame).toBe(seconds(3));
  });

  it('mientras se arrastra un control, el sonido se actualiza de a ratos y al soltar queda al día', () => {
    const { controller, player } = editorOf(projectOf(clipOf('a', seconds(10))));
    player.setProject.mockClear();
    for (let gainDb = 1; gainDb <= 10; gainDb += 1) controller.preview((project) => updateClip(project, 'a', { gainDb }));
    expect(player.setProject).not.toHaveBeenCalled();
    controller.commit();
    expect(player.setProject).toHaveBeenCalledOnce();
    expect(player.setProject.mock.calls[0]![0].clips[0]!.gainDb).toBe(10);
  });

  it('en el final, reproducir vuelve a empezar, dentro del mismo toque', () => {
    const { controller, player } = editorOf(projectOf(clipOf('a', seconds(10))));
    controller.seek(seconds(10));
    controller.play();
    expect(player.seek).toHaveBeenLastCalledWith(0);
    expect(player.play).toHaveBeenCalledOnce();
  });
});

describe('guardado', () => {
  it('un cambio suelto se guarda enseguida', async () => {
    const { controller, save } = editorOf(projectOf(clipOf('a', seconds(10))));
    controller.seek(seconds(4));
    controller.split();
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0]![0]).toBe(controller.project);
    await vi.advanceTimersByTimeAsync(0);
    controller.undo();
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('al cerrar la página deja una copia inmediata solo de lo que falta guardar', async () => {
    const { controller, save, saveDraft } = editorOf(projectOf(clipOf('a', seconds(10))));
    controller.saveNow();
    expect(saveDraft).not.toHaveBeenCalled();
    controller.preview((project) => updateClip(project, 'a', { gainDb: 1 }));
    controller.saveNow();
    expect(saveDraft).toHaveBeenLastCalledWith(controller.project);
    expect(save).toHaveBeenCalledOnce();
    // Empezó a guardarse, pero todavía no terminó.
    controller.saveNow();
    expect(saveDraft).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(0);
    controller.saveNow();
    expect(saveDraft).toHaveBeenCalledTimes(2);
  });

  it('si al salir no se pudo guardar, lo dice y deja el borrador', async () => {
    const { controller, save, saveDraft } = editorOf(projectOf(clipOf('a', seconds(10))));
    expect(await controller.dispose()).toBe(true);
    save.mockRejectedValue(new Error('disco'));
    controller.edit((project) => updateClip(project, 'a', { gainDb: 1 }));
    expect(await controller.dispose()).toBe(false);
    expect(saveDraft).toHaveBeenLastCalledWith(controller.project);
  });

  it('arrastrando un control guarda una vez, un rato después del último valor', async () => {
    const { controller, save } = editorOf(projectOf(clipOf('a', seconds(10))));
    controller.preview((project) => updateClip(project, 'a', { gainDb: 1 }));
    vi.advanceTimersByTime(300);
    controller.preview((project) => updateClip(project, 'a', { gainDb: 2 }));
    expect(controller.store.getState().save).toBe('saving');
    await vi.advanceTimersByTimeAsync(700);
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0]![0]).toBe(controller.project);
    expect(controller.store.getState().save).toBe('saved');
  });

  it('al salir guarda lo que faltaba', () => {
    const { controller, save, player } = editorOf(projectOf(clipOf('a', seconds(10))));
    controller.edit((project) => updateClip(project, 'a', { gainDb: 1 }));
    controller.dispose();
    expect(save).toHaveBeenCalledOnce();
    expect(player.dispose).toHaveBeenCalledOnce();
  });

  it('una canción que llega después de salir no toca el proyecto cerrado', async () => {
    const { controller, save, player } = editorOf(projectOf(clipOf('a', seconds(10))));
    await controller.dispose();
    player.setProject.mockClear();
    expect(controller.addSources([sourceOf('s2', seconds(5))], {})).toEqual([]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(player.setProject).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(controller.project.clips).toHaveLength(1);
  });

  it('si falla avisa, y reintentar guarda lo último', async () => {
    const statuses: SaveStatus[] = [];
    const save = vi.fn<(project: unknown) => Promise<void>>().mockRejectedValueOnce(new Error('disco'));
    const autosave = new Autosave({ save, saveDraft: () => {}, onStatus: (status) => statuses.push(status), isFull: () => true });
    const project = projectOf(clipOf('a', 1000));
    autosave.schedule(project, true);
    await autosave.flush();
    expect(statuses).toEqual(['saving', 'full']);
    await autosave.flush();
    expect(save).toHaveBeenLastCalledWith(project);
    expect(statuses.at(-1)).toBe('saved');
  });

  it('un cambio durante un guardado lento no se pierde', async () => {
    let finish: (() => void) | undefined;
    const save = vi.fn<(project: unknown) => Promise<void>>().mockImplementationOnce(() => new Promise((resolve) => (finish = resolve))).mockResolvedValue();
    const autosave = new Autosave({ save, saveDraft: () => {}, onStatus: () => {}, isFull: () => false });
    const [first, second] = [projectOf(clipOf('a', 1000)), projectOf(clipOf('b', 1000))];
    autosave.schedule(first);
    const running = autosave.flush();
    autosave.schedule(second);
    const last = autosave.flush();
    finish?.();
    await Promise.all([running, last]);
    expect(save.mock.calls.map(([project]) => project)).toEqual([first, second]);
  });
});

describe('herramientas', () => {
  it.each([true, false])('la barra no repite ninguna y tiene todas las de su grupo (con fragmento: %s)', (hasFragment) => {
    const tools = toolbarTools(hasFragment);
    expect(new Set(tools).size).toBe(tools.length);
    expect(tools).toEqual(expect.arrayContaining([...(hasFragment ? FRAGMENT_TOOLS : GENERAL_TOOLS)]));
    expect(tools[0]).toBe('split');
  });

  it('«Quedarme con este bloque» está en «Más» solo si hay otros', () => {
    expect(moreFragmentTools(2)).toContain('keep');
    expect(moreFragmentTools(1)).not.toContain('keep');
  });
});

describe('teclado', () => {
  it('corta, elimina, deshace y rehace', () => {
    const { controller } = editorOf(projectOf(clipOf('a', seconds(10))));
    controller.seek(seconds(4));
    runShortcut(controller, press('s'));
    runShortcut(controller, press('Delete'));
    expect(controller.total).toBe(seconds(4));
    runShortcut(controller, press('z', { ctrlKey: true }));
    expect(controller.project.clips).toHaveLength(2);
    runShortcut(controller, press('Z', { ctrlKey: true, shiftKey: true }));
    expect(controller.project.clips).toHaveLength(1);
  });

  it('deja pasar las teclas que no usa', () => {
    const { controller } = editorOf(projectOf(clipOf('a', seconds(10))));
    expect(runShortcut(controller, press('r', { ctrlKey: true }))).toBe(false);
    expect(runShortcut(controller, press('Tab'))).toBe(false);
  });
});

it('muestra tamaños y fechas como los diría una persona', () => {
  expect(formatBytes(6_000_000)).toBe('6 MB');
  expect(formatBytes(1_250_000_000)).toBe('1,3 GB');
  const now = new Date(2026, 5, 10, 1, 0).getTime();
  expect(relativeDate(now - 20_000, now)).toBe('recién');
  expect(relativeDate(now - 5 * 60_000, now)).toBe('hace 5 minutos');
  expect(relativeDate(now - 3 * 3_600_000, now)).toBe('ayer');
  expect(relativeDate(new Date(2026, 2, 12).getTime(), now)).toBe('12 de marzo');
});
