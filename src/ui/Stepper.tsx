import { es } from '@/core/i18n';
import { IconButton } from './Button';
import { MinusIcon, PlusIcon } from './icons';
import { Range } from './Range';

interface StepperProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** Valor al que vuelve tocando el número. */
  resetTo: number;
  /** Cómo se muestra el valor, con su unidad. */
  format: (value: number) => string;
  disabled?: boolean;
  onChange: (value: number) => void;
  /** Al terminar un cambio: soltar el control o tocar un botón. Puede repetirse sin cambios nuevos. */
  onCommit?: () => void;
  /** El sistema cortó el gesto: tiene que volver el valor de antes. */
  onCancel?: () => void;
}

/** Ajuste numérico: el control para acercarse y los botones para afinar. */
export function Stepper({ label, value, min, max, step, resetTo, format, disabled, onChange, onCommit, onCancel }: StepperProps) {
  const text = format(value);
  const set = (next: number) => {
    onChange(next);
    onCommit?.();
  };
  // Se cuenta en pasos enteros: sumar 0,05 muchas veces arrastra error.
  const move = (steps: number) => set(Math.min(max, Math.max(min, Number(((Math.round(value / step) + steps) * step).toFixed(6)))));

  return (
    <div role="group" aria-label={label}>
      <div className="flex min-h-11 items-center justify-between gap-3">
        <span className="font-medium">{label}</span>
        <button
          type="button"
          aria-label={es.stepper.reset(label, text)}
          disabled={disabled || value === resetTo}
          onClick={() => set(resetTo)}
          className="tabular min-h-11 min-w-16 rounded-md px-2 text-right font-semibold enabled:hover:bg-raised"
        >
          {text}
        </button>
      </div>
      <div className="flex items-center gap-1">
        <IconButton label={es.stepper.decrease(label)} disabled={disabled || value <= min} onClick={() => move(-1)} className="-ml-2.5">
          <MinusIcon />
        </IconButton>
        <Range label={label} value={value} min={min} max={max} step={step} valueText={text} disabled={disabled} onChange={onChange} onCommit={onCommit} onCancel={onCancel} />
        <IconButton label={es.stepper.increase(label)} disabled={disabled || value >= max} onClick={() => move(1)} className="-mr-2.5">
          <PlusIcon />
        </IconButton>
      </div>
    </div>
  );
}
