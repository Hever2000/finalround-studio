// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { splitAt } from '@/domain/operations';
import { secondsToFrames, type Project } from '@/domain/project';
import { TimeField } from '@/features/editor/components/TimeField';
import { MoreSheet } from '@/features/editor/components/MoreSheet';
import { Toolbar } from '@/features/editor/components/Toolbar';
import { Transport } from '@/features/editor/components/Transport';
import { EditorContext } from '@/features/editor/model/context';
import { ActivePanel } from '@/features/editor/tools/panels';
import type { EditorTool } from '@/features/editor/tools/toolList';
import { ExportSheet } from '@/features/export';
import { ImportQueue } from '@/features/import';
import { Toaster } from '@/ui/toast';
import { editorOf } from '../helpers/editor';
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
    render(<TimeField label="Inicio" frames={seconds(10)} onChange={onChange} />);
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Inicio' });
    await userEvent.clear(input);
    await userEvent.type(input, '1:05,5{Enter}');
    expect(onChange).toHaveBeenLastCalledWith(seconds(65.5));
    await userEvent.clear(input);
    await userEvent.type(input, 'hola{Enter}');
    expect(onChange).toHaveBeenCalledOnce();
    expect(input.value).toBe('0:10.0');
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
