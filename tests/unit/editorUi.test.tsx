// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sourcesRepo } from '@/core/db';
import { moveClip, splitAt, updateClip } from '@/domain/operations';
import { secondsToFrames, type Project } from '@/domain/project';
import { clipGap } from '@/domain/timeline';
import { TimeField } from '@/features/editor/components/TimeField';
import { MoreSheet } from '@/features/editor/components/MoreSheet';
import { OrderSheet } from '@/features/editor/components/OrderSheet';
import { Toolbar } from '@/features/editor/components/Toolbar';
import { Transport } from '@/features/editor/components/Transport';
import { EditorContext } from '@/features/editor/model/context';
import { addSavedSongs } from '@/features/editor/openEditor';
import { ActivePanel } from '@/features/editor/tools/panels';
import type { EditorTool } from '@/features/editor/tools/toolList';
import { ExportSheet } from '@/features/export';
import { ImportQueue } from '@/features/import';
import { showToast, Toaster } from '@/ui/toast';
import { editorOf, sourceOf } from '../helpers/editor';
import { clipOf, projectOf } from '../helpers/projects';

afterEach(cleanup);

const seconds = secondsToFrames;

function renderWith(project: Project, children: React.ReactNode) {
  const editor = editorOf(project);
  render(<EditorContext value={{ controller: editor.controller, imports: new ImportQueue(async () => {}), release: () => {} }}>{children}</EditorContext>);
  return editor;
}

describe('campo de tiempo', () => {
  it('acepta lo que se escribe y descarta lo que no se entiende', async () => {
    const onChange = vi.fn<(frames: number) => void>();
    render(<><TimeField label="Inicio" frames={seconds(10)} onChange={onChange} /><Toaster /></>);
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Inicio' });
    // El teclado numérico del iPhone no tiene dos puntos.
    expect(input.inputMode).toBe('text');
    await userEvent.clear(input);
    await userEvent.type(input, '1:05,5{Enter}');
    expect(onChange).toHaveBeenLastCalledWith(seconds(65.5));
    expect(screen.getByRole('status').textContent).toBe('');
    await userEvent.clear(input);
    await userEvent.type(input, 'hola{Enter}');
    expect(onChange).toHaveBeenCalledOnce();
    expect(input.value).toBe('0:10.0');
    expect(screen.getByRole('status').textContent).toMatch(/No se entendió «hola»/);
  });

  it('lo escrito no se pierde si el campo se va sin perder el foco', async () => {
    const onChange = vi.fn<(frames: number) => void>();
    const { unmount } = render(<TimeField label="Inicio" frames={seconds(10)} onChange={onChange} />);
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Inicio' });
    fireEvent.change(input, { target: { value: '0:12' } });
    expect(onChange).not.toHaveBeenCalled();
    unmount();
    expect(onChange.mock.calls).toEqual([[seconds(12)]]);
  });

  it('los botones parten de lo que se está escribiendo, aunque el campo siga con el foco', () => {
    const onChange = vi.fn<(frames: number) => void>();
    const { unmount } = render(<TimeField label="Inicio" frames={seconds(10)} steps={[1]} onChange={onChange} />);
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Inicio' });
    fireEvent.change(input, { target: { value: '0:12' } });
    // En iOS, tocar un botón no le saca el foco al campo.
    fireEvent.click(screen.getByRole('button', { name: 'Inicio: 1 s después' }));
    expect(input.value).toBe('0:10.0');
    unmount();
    expect(onChange.mock.calls).toEqual([[seconds(13)]]);
  });

  it('entrar y salir sin escribir no cambia nada, aunque el valor no sea redondo', async () => {
    const onChange = vi.fn<(frames: number) => void>();
    render(<TimeField label="Inicio" frames={seconds(10) + 1234} onChange={onChange} />);
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Inicio' });
    await userEvent.click(input);
    await userEvent.tab();
    await userEvent.click(input);
    await userEvent.type(input, '5{Backspace}{Enter}');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('los botones corren el tiempo de a poco', async () => {
    const onChange = vi.fn<(frames: number) => void>();
    render(<TimeField label="Inicio" frames={seconds(10)} steps={[0.1, 1]} onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: 'Inicio: 0,1 s antes' }));
    expect(onChange).toHaveBeenLastCalledWith(seconds(10) - seconds(0.1));
    await userEvent.click(screen.getByRole('button', { name: 'Inicio: 1 s después' }));
    expect(onChange).toHaveBeenLastCalledWith(seconds(11));
  });
});

describe('paneles', () => {
  it('«Quiero que dure» calcula la velocidad', async () => {
    const { controller } = renderWith(projectOf(clipOf('a', seconds(60))), <ActivePanel />);
    controller.openPanel('speed');
    const input = await screen.findByRole('textbox', { name: 'Quiero que dure' });
    await userEvent.clear(input);
    await userEvent.type(input, '0:48{Enter}');
    expect(controller.project.clips[0]!.speed).toBeCloseTo(1.25, 4);
    expect(controller.total).toBe(seconds(48));
  });

  it('la velocidad se puede aplicar a todos los fragmentos de la canción', async () => {
    const other = clipOf('b', seconds(10), { sourceId: 'src-a' });
    const { controller } = renderWith(projectOf(clipOf('a', seconds(10)), other, clipOf('c', seconds(10))), <ActivePanel />);
    controller.selectClip('a');
    controller.openPanel('speed');
    await userEvent.click(await screen.findByRole('switch', { name: 'Aplicar a toda la canción' }));
    await userEvent.click(screen.getByRole('button', { name: '0,9×' }));
    expect(controller.project.clips.map((clip) => clip.speed)).toEqual([0.9, 0.9, 1]);
  });

  it('la transición se elige, y sin segundo fragmento explica qué falta', async () => {
    const { controller } = renderWith(projectOf(clipOf('a', seconds(20)), clipOf('b', seconds(20))), <ActivePanel />);
    controller.openTransition('b');
    await userEvent.click(await screen.findByRole('button', { name: 'Fundido cruzado' }));
    expect(controller.project.clips[1]!.crossfade).toBe(seconds(2));

    // Silencio y fundido se reemplazan entre sí.
    await userEvent.click(screen.getByRole('button', { name: 'Silencio' }));
    expect(controller.project.clips[1]).toMatchObject({ crossfade: 0, gap: seconds(2) });
    await userEvent.click(screen.getByRole('button', { name: 'Duración del silencio: 1 s después' }));
    expect(controller.project.clips[1]!.gap).toBe(seconds(3));
    for (let i = 0; i < 4; i += 1) await userEvent.click(screen.getByRole('button', { name: 'Duración del silencio: 1 s antes' }));
    expect(controller.project.clips[1]!.gap).toBe(seconds(0.1));
    await userEvent.click(screen.getByRole('button', { name: 'Corte directo' }));
    expect(controller.total).toBe(seconds(40));

    controller.removeClip('b');
    controller.selectClip('a');
    controller.openPanel('transition');
    expect(await screen.findByText(/hacen falta dos bloques/)).toBeTruthy();
  });
});

const write = async (name: string, value: string) => fireEvent.change(await screen.findByRole('textbox', { name }), { target: { value } });
const clipNamed = (project: Project, id: string) => project.clips.find((clip) => clip.id === id);
const edges = ({ clips }: Project) => clips.map(({ id, start, end }) => [id, start, end]);
const toast = () => screen.getByRole('status').textContent;
// El aviso es de toda la app: el de una prueba anterior no tiene que contar.
const renderPanel = (project: Project) => {
  act(() => showToast(''));
  return renderWith(project, <><ActivePanel /><Toaster /></>).controller;
};
const three = () => projectOf(clipOf('a', seconds(20)), clipOf('b', seconds(20)), clipOf('c', seconds(20)));

describe('lo que se está escribiendo, si el panel cambia sin que el campo pierda el foco', () => {
  it('en Recortar queda en el bloque donde se escribió al elegir otro', async () => {
    const controller = renderPanel(three());
    controller.selectClip('a');
    controller.openPanel('trim');
    await write('Termina en', '0:12');
    const others = edges(controller.project).slice(1);
    act(() => controller.selectClip('b'));
    expect(clipNamed(controller.project, 'a')!.end).toBe(seconds(12));
    expect(edges(controller.project).slice(1)).toEqual(others);
    expect(controller.store.getState()).toMatchObject({ selectedClipId: 'b', panel: 'trim' });
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Termina en' }).value).toBe('0:20.0');
    expect(toast()).toBe('');
  });

  it('en Recortar, deshacer algo del mismo bloque no lo pasa a otro', async () => {
    const controller = renderPanel(three());
    controller.selectClip('a');
    controller.openPanel('trim');
    act(() => void controller.edit((project) => updateClip(project, 'a', { gainDb: -3 })));
    await write('Termina en', '0:12');
    act(() => void controller.undo());
    const others = edges(controller.project).slice(1);
    act(() => controller.selectClip('b'));
    expect(clipNamed(controller.project, 'a')).toMatchObject({ end: seconds(12), gainDb: 0 });
    expect(edges(controller.project).slice(1)).toEqual(others);
  });

  it.each([['trim', 'Termina en', '0:12'], ['trim', 'Termina en', 'hola'], ['speed', 'Quiero que dure', '9:00']] as const)('en %s, «%s» con %s se descarta sin avisos si el bloque se elimina o deja de existir', async (panel, field, value) => {
    const controller = renderPanel(three());
    controller.selectClip('a');
    controller.openPanel(panel);
    await write(field, value);
    act(() => controller.removeClip('a'));
    expect(controller.project.clips).toEqual(three().clips.slice(1));
    expect(controller.store.getState().history.past).toHaveLength(1);
    expect(toast()).toBe('');

    // Un bloque que solo existe por el paso que se deshace.
    act(() => controller.selectClip('b'));
    act(() => controller.duplicateSelected());
    act(() => void controller.openPanel(panel));
    await write(field, value);
    act(() => void controller.undo());
    expect(controller.project.clips).toEqual(three().clips.slice(1));
    expect(controller.store.getState().history.future).toHaveLength(1);
    expect(toast()).toBe('');
  });

  it('en Transición no pasa a la canción que ocupa el lugar de la otra', async () => {
    const controller = renderPanel(three());
    controller.openTransition('c');
    await write('Antes, «src-b» termina en', '0:12');
    act(() => controller.removeClip('b'));
    expect(controller.project.clips).toEqual([three().clips[0], three().clips[2]]);
    const replacement = screen.getByRole<HTMLInputElement>('textbox', { name: 'Antes, «src-a» termina en' });
    expect(replacement.value).toBe('0:20.0');

    // Al reordenar, la canción sigue estando: ahí sí se aplica, pero a ella.
    act(() => void controller.undo());
    await write('Antes, «src-b» termina en', '0:12');
    act(() => void controller.edit((project) => moveClip(project, 'b', 0)));
    expect(edges(controller.project)).toEqual([['b', 0, seconds(12)], ['a', 0, seconds(20)], ['c', 0, seconds(20)]]);
    expect(toast()).toBe('');
  });

  it('la duración del silencio no vuelve a ponerlo si se eligió otra unión o se deshizo', async () => {
    const controller = renderPanel(three());
    controller.openTransition('b');
    for (const [type, crossfade] of [['Fundido cruzado', seconds(2)], ['Corte directo', 0]] as const) {
      await userEvent.click(await screen.findByRole('button', { name: 'Silencio' }));
      await write('Duración del silencio', '0:05');
      // En iOS, tocar un botón no le saca el foco al campo.
      fireEvent.click(screen.getByRole('button', { name: type }));
      const joined = clipNamed(controller.project, 'b')!;
      expect([clipGap(joined), joined.crossfade]).toEqual([0, crossfade]);
    }
    await userEvent.click(await screen.findByRole('button', { name: 'Silencio' }));
    await write('Duración del silencio', '0:05');
    act(() => void controller.undo());
    expect(clipGap(clipNamed(controller.project, 'b')!)).toBe(0);
    expect(controller.store.getState().history.future).toHaveLength(1);
  });
});

describe('gesto cortado por el sistema', () => {
  it('desplazar el panel con el dedo sobre un control no cambia su valor ni el de otro', async () => {
    const { controller } = renderWith(projectOf(clipOf('a', seconds(20))), <ActivePanel />);
    controller.openPanel('speed');
    const slider = await screen.findByRole('slider', { name: 'Velocidad' });
    fireEvent.pointerDown(slider);
    fireEvent.change(slider, { target: { value: '1.5' } });
    expect(controller.project.clips[0]!.speed).toBe(1.5);
    fireEvent.pointerCancel(slider);
    expect(controller.project.clips[0]!.speed).toBe(1);
    expect(controller.store.getState().history.past).toHaveLength(0);
    fireEvent.pointerDown(slider);
    fireEvent.change(slider, { target: { value: '1.2' } });
    fireEvent.pointerUp(slider);
    expect(controller.project.clips[0]!.speed).toBe(1.2);
  });
});

it('escuchar una transición apaga el bucle que no la deja llegar', async () => {
  const { controller } = renderWith(projectOf(clipOf('a', seconds(20)), clipOf('b', seconds(20))), <><ActivePanel /><Toaster /></>);
  controller.selectClip('a');
  controller.startLoop();
  controller.openTransition('b');
  await userEvent.click(await screen.findByRole('button', { name: 'Escuchar transición' }));
  expect(controller.position.getState().frame).toBe(seconds(16));
  expect(controller.store.getState()).toMatchObject({ loop: null, status: 'playing' });
  expect(screen.getByRole('status').textContent).toBe('Se apagó el bucle');
});

describe('una canción que ya no está', () => {
  it('Recortar lo explica, y el silencio de antes se puede ajustar igual', async () => {
    const { controller } = renderWith(projectOf(clipOf('a', seconds(20))), <ActivePanel />);
    controller.store.setState({ sources: {}, missing: ['src-a'] });
    controller.openPanel('trim');
    expect(await screen.findByText(/Falta el audio de esta canción/)).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Empieza en' })).toBeNull();
    await set('Silencio antes', '0:02');
    expect(controller.project.clips[0]!.gap).toBe(seconds(2));
  });

  it('en Transición solo se recorta la que tiene audio', async () => {
    const { controller } = renderWith(projectOf(clipOf('a', seconds(20)), clipOf('b', seconds(20))), <ActivePanel />);
    controller.store.setState({ sources: { 'src-b': sourceOf('src-b', seconds(20), 'Vals') }, missing: ['src-a'] });
    controller.openTransition('b');
    expect(await screen.findByText(/Falta el audio de esta canción/)).toBeTruthy();
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    expect(screen.getByRole('textbox', { name: 'Después, «Vals» empieza en' })).toBeTruthy();
  });
});

it('Fundidos avisa cuando no entran en el bloque', async () => {
  const { controller } = renderWith(projectOf(clipOf('a', seconds(4), { fadeIn: seconds(5), fadeOut: seconds(3) })), <ActivePanel />);
  controller.openPanel('fades');
  expect(await screen.findByText('No entra completo: dura 2,5 s.')).toBeTruthy();
  expect(screen.getByText('No entra completo: dura 1,5 s.')).toBeTruthy();
  await userEvent.click(within(screen.getByRole('group', { name: 'Valores comunes de sube al empezar' })).getByRole('button', { name: '1 s' }));
  expect(screen.queryByText(/No entra completo/)).toBeNull();
});

it('si no se pueden agregar canciones guardadas, lo dice', async () => {
  const { controller } = renderWith(projectOf(clipOf('a', seconds(4))), <Toaster />);
  vi.spyOn(sourcesRepo, 'getAnalyses').mockRejectedValue(new Error('disco'));
  await act(() => addSavedSongs(controller, [sourceOf('s2', seconds(5))]));
  expect(screen.getByRole('status').textContent).toMatch(/No se pudieron agregar/);
  expect(controller.project.clips).toHaveLength(1);
});

describe('fundidos de un fragmento cortado', () => {
  it('muestra que es una parte, y elegir una duración empieza uno nuevo', async () => {
    const { controller } = renderWith(splitAt(projectOf(clipOf('a', seconds(20), { fadeOut: seconds(10) })), seconds(14)), <ActivePanel />);
    controller.selectClip(controller.project.clips[0]!.id);
    controller.openPanel('fades');
    expect((await screen.findByRole('slider', { name: 'Baja al terminar' })).getAttribute('aria-valuetext')).toBe('Una parte');
    expect(screen.getByRole('slider', { name: 'Sube al empezar' }).getAttribute('aria-valuetext')).toBe('Sin');
    expect(screen.getByText(/una parte de un fundido que cortaste/)).toBeTruthy();
    const presets = within(screen.getByRole('group', { name: 'Valores comunes de baja al terminar' }));
    // Diez segundos dura la curva entera: elegirlos igual tiene que valer.
    await userEvent.click(presets.getByRole('button', { name: '10 s' }));
    expect(controller.project.clips[0]).toMatchObject({ fadeOut: seconds(10) });
    expect(controller.project.clips[0]).not.toHaveProperty('fadeOutOffset');
    expect(screen.getByRole('slider', { name: 'Baja al terminar' }).getAttribute('aria-valuetext')).toBe('10 s');
    expect(screen.queryByText(/una parte de un fundido/)).toBeNull();
  });
});

it('repetir un fragmento muestra cuánto va a durar', async () => {
  const { controller } = renderWith(projectOf(clipOf('a', seconds(4), { repeat: 20 })), <ActivePanel />);
  controller.openPanel('loop');
  // Más de lo que ofrece el control: se respeta.
  expect((await screen.findByRole('slider', { name: 'Veces que suena' })).getAttribute('aria-valuetext')).toBe('×20');
  await userEvent.click(screen.getByRole('button', { name: '×4' }));
  expect(screen.getByText('En total dura 0:16.')).toBeTruthy();
  expect(controller.total).toBe(seconds(16));
});

async function set(name: string, value: string) {
  const input = await screen.findByRole('textbox', { name });
  await userEvent.clear(input);
  await userEvent.type(input, `${value}{Enter}`);
}

it('Recortar dice por qué un borde no llegó adonde se pidió', async () => {
  const project = splitAt(projectOf(clipOf('a', seconds(20))), seconds(8));
  const { controller } = renderWith(project, <><ActivePanel /><Toaster /></>);
  controller.selectClip(project.clips[1]!.id);
  controller.openPanel('trim');
  await set('Empieza en', '0:10');
  expect(screen.queryByText('Frena en el bloque de al lado.')).toBeNull();
  expect(controller.project.clips[1]).toMatchObject({ start: seconds(10), gap: seconds(2) });
  await set('Empieza en', '0:03');
  expect(screen.getByText('Frena en el bloque de al lado.')).toBeTruthy();
  expect(controller.project).toEqual(project);
  await set('Empieza en', '0:50');
  expect(screen.getByText('Más corto no se puede.')).toBeTruthy();
  await set('Termina en', '9:00');
  expect(screen.getByText('La canción no tiene más audio.')).toBeTruthy();
  act(() => controller.selectClip(controller.project.clips[0]!.id));
  await set('Empieza en', '0:02');
  await set('Silencio antes', '0:01');
  await set('Empieza en', '0:00');
  expect(screen.getByText(/Ya está al comienzo de la pieza/)).toBeTruthy();
});

it('el bucle dice qué se repite', async () => {
  const { controller } = renderWith(projectOf(clipOf('a', seconds(4)), clipOf('b', seconds(4))), <><Transport /><Toaster /></>);
  await userEvent.click(screen.getByRole('button', { name: 'Escuchar toda la pieza en bucle' }));
  expect(screen.getByRole('status').textContent).toBe('Toda la pieza en bucle');
  await userEvent.click(screen.getByRole('button', { name: 'Toda la pieza en bucle', pressed: true }));
  controller.selectClip('b');
  await userEvent.click(await screen.findByRole('button', { name: 'Escuchar este bloque en bucle' }));
  expect(screen.getByRole('status').textContent).toBe('Este bloque en bucle');
  controller.selectClip('a');
  expect(await screen.findByRole('button', { name: 'Otro bloque en bucle', pressed: true })).toBeTruthy();
});

/** jsdom no abre diálogos ni conoce las preferencias del sistema. */
function stubDialogs(): void {
  HTMLDialogElement.prototype.showModal = vi.fn<(this: HTMLDialogElement) => void>(function () {
    this.open = true;
  });
  HTMLDialogElement.prototype.close = vi.fn<() => void>();
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
}

it('«Más» aclara qué bloque se usa solo si no hay uno elegido', async () => {
  stubDialogs();
  const { controller } = renderWith(projectOf(clipOf('a', seconds(4)), clipOf('b', seconds(4))), <MoreSheet onTool={() => {}} onClose={() => {}} />);
  expect(screen.getByText('Se usa el bloque donde está el cursor.')).toBeTruthy();
  act(() => controller.selectClip('b'));
  expect(screen.queryByText('Se usa el bloque donde está el cursor.')).toBeNull();
});

it('«Más» dice lo mismo que la barra: un bloque en silencio se activa', () => {
  stubDialogs();
  const { controller } = renderWith(projectOf(clipOf('a', seconds(4)), clipOf('b', seconds(4), { muted: true })), <MoreSheet onTool={() => {}} onClose={() => {}} />);
  expect(screen.getByRole('button', { name: 'Silenciar' })).toBeTruthy();
  act(() => controller.selectClip('b'));
  expect(screen.getByRole('button', { name: 'Activar sonido' })).toBeTruthy();
  // Sin uno elegido, vale el que está bajo el cursor.
  act(() => {
    controller.selectClip(null);
    controller.seek(seconds(6));
  });
  expect(screen.getByRole('button', { name: 'Activar sonido' })).toBeTruthy();
});

it('en Orden, eliminar se confirma y se puede deshacer sin salir', async () => {
  stubDialogs();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const { controller } = renderWith(projectOf(clipOf('a', seconds(4)), clipOf('b', seconds(4))), <OrderSheet onAdd={() => {}} onClose={() => {}} />);
  expect(screen.queryByRole('button', { name: 'Deshacer' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Eliminar src-b' }));
  expect(screen.getByText('Bloque eliminado')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Deshacer' }));
  expect(controller.project.clips).toHaveLength(2);
  expect(screen.queryByRole('button', { name: 'Deshacer' })).toBeNull();
  expect(screen.queryByText('Bloque eliminado')).toBeNull();
});

it('exportar ofrece el fragmento elegido, con lo que dura y pesa', async () => {
  stubDialogs();
  const project = projectOf(clipOf('a', seconds(40)), clipOf('b', seconds(20), { gap: seconds(5), speed: 0.5 }));
  const { rerender } = render(<ExportSheet project={project} sources={[]} analyses={[]} clipId="b" onClose={() => {}} />);
  expect(screen.getByText(/Dura 1:25/)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Solo este bloque' }));
  expect(screen.getByText(/Dura 0:40 y pesa unos 1,6 MB/)).toBeTruthy();
  rerender(<ExportSheet project={project} sources={[]} analyses={[]} clipId={null} onClose={() => {}} />);
  expect(screen.queryByRole('button', { name: 'Solo este bloque' })).toBeNull();
  expect(screen.getByText(/Dura 1:25/)).toBeTruthy();
});

it('el primer fragmento también puede tener silencio antes, desde Recortar', async () => {
  const { controller } = renderWith(projectOf(clipOf('a', seconds(10))), <ActivePanel />);
  controller.selectClip('a');
  controller.openPanel('trim');
  const input = await screen.findByRole('textbox', { name: 'Silencio antes' });
  await userEvent.clear(input);
  await userEvent.type(input, '3{Enter}');
  expect(controller.project.clips[0]!.gap).toBe(seconds(3));
  expect(controller.total).toBe(seconds(13));
});

it('la barra pone primero lo más usado y muestra lo del fragmento al elegirlo', async () => {
  const onTool = vi.fn<(tool: EditorTool) => void>();
  const { controller } = renderWith(projectOf(clipOf('a', seconds(10), { muted: true })), <Toolbar onTool={onTool} onMore={() => {}} />);
  const bar = within(screen.getByRole('toolbar'));
  expect(bar.getAllByRole('button')[0]!.textContent).toBe('Cortar acá');
  controller.selectClip('a');
  // Un fragmento en silencio ofrece lo contrario.
  await userEvent.click(await bar.findByRole('button', { name: 'Activar sonido' }));
  expect(onTool).toHaveBeenCalledWith('mute');
});
