// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Sheet } from '@/ui/Sheet';
import { Stepper } from '@/ui/Stepper';
import { SwitchRow } from '@/ui/SwitchRow';

afterEach(cleanup);

const format = (speed: number) => `${speed}×`;

function Speed({ initial, onCommit }: { initial: number; onCommit?: () => void }) {
  const [value, setValue] = useState(initial);
  return <Stepper label="Velocidad" value={value} min={0.5} max={2} step={0.05} resetTo={1} format={format} onChange={setValue} onCommit={onCommit} />;
}

describe('Stepper', () => {
  it('sube y baja de a un paso, sin arrastrar error', async () => {
    const onCommit = vi.fn<() => void>();
    render(<Speed initial={1} onCommit={onCommit} />);
    const up = screen.getByRole('button', { name: 'Subir velocidad' });
    for (let i = 0; i < 7; i += 1) await userEvent.click(up);
    expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toBe('1.35×');
    expect(onCommit).toHaveBeenCalledTimes(7);
  });

  it('tocar el valor lo restablece', async () => {
    render(<Speed initial={1.4} />);
    const value = screen.getByRole<HTMLButtonElement>('button', { name: /Tocá para restablecer/ });
    await userEvent.click(value);
    expect(value.textContent).toBe('1×');
    expect(value.disabled).toBe(true);
  });

  it('frena en los límites', () => {
    render(<Speed initial={2} />);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Subir velocidad' }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Bajar velocidad' }).disabled).toBe(false);
  });
});

describe('panel modal', () => {
  it('se cierra tocando el fondo, y no al soltar afuera algo que empezó adentro', () => {
    // jsdom no abre diálogos ni conoce las preferencias del sistema.
    HTMLDialogElement.prototype.showModal = vi.fn<() => void>();
    HTMLDialogElement.prototype.close = vi.fn<() => void>();
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const onClose = vi.fn<() => void>();
    render(<Sheet title="Nombre" onClose={onClose}><input /></Sheet>);
    const dialog = screen.getByRole('dialog', { hidden: true });
    fireEvent.pointerDown(screen.getByRole('textbox', { hidden: true }));
    fireEvent.click(dialog);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(dialog);
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe('SwitchRow', () => {
  it('toda la fila cambia el valor', async () => {
    const onChange = vi.fn<(checked: boolean) => void>();
    render(<SwitchRow label="Normalizar" detail="Volumen parejo" checked={false} onChange={onChange} />);
    await userEvent.click(screen.getByText('Volumen parejo'));
    expect(onChange).toHaveBeenCalledWith(true);
    expect(screen.getByRole('switch', { name: 'Normalizar' }).getAttribute('aria-checked')).toBe('false');
  });
});
