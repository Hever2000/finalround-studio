import { useId } from 'react';

interface SwitchRowProps {
  label: string;
  detail?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

/** Toda la fila enciende y apaga. */
export function SwitchRow({ label, detail, checked, disabled, onChange }: SwitchRowProps) {
  const id = useId();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={id}
      aria-describedby={detail ? `${id}-detail` : undefined}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex min-h-12 w-full items-center justify-between gap-4 py-1.5 text-left disabled:opacity-40"
    >
      <span className="min-w-0">
        <span id={id} className="block font-medium">
          {label}
        </span>
        {detail && (
          <span id={`${id}-detail`} className="block text-sm text-muted">
            {detail}
          </span>
        )}
      </span>
      <span aria-hidden="true" className={`flex h-7 w-12 shrink-0 items-center rounded-full px-1 transition-colors ${checked ? 'bg-action' : 'bg-line'}`}>
        <span className={`size-5 rounded-full transition-transform ${checked ? 'translate-x-5 bg-on-action' : 'bg-text'}`} />
      </span>
    </button>
  );
}
