import { useId, useState } from 'react';
import { es } from '@/core/i18n';
import { parseTime } from '@/domain/format';
import { secondsToFrames } from '@/domain/project';
import { formatEditable, formatSeconds } from '../format';

interface TimeFieldProps {
  label: string;
  frames: number;
  /** Segundos que suman o restan los botones, de menor a mayor. Vacío: solo se escribe. */
  steps?: readonly number[];
  onChange: (frames: number) => void;
}

/** Un tiempo que se puede escribir o correr de a poco. */
export function TimeField({ label, frames, steps = [0.1], onChange }: TimeFieldProps) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    // Lo que se muestra está redondeado: sin cambios escritos, aplicarlo movería el valor.
    const parsed = draft === null || draft === formatEditable(frames) ? null : parseTime(draft);
    // Lo que no se entiende se descarta y vuelve el valor anterior.
    if (parsed !== null) onChange(parsed);
    setDraft(null);
  };
  const nudge = (seconds: number, direction: 1 | -1) => (
    <button
      key={seconds}
      type="button"
      aria-label={direction > 0 ? es.time.later(label, formatSeconds(seconds)) : es.time.earlier(label, formatSeconds(seconds))}
      onClick={() => onChange(frames + direction * secondsToFrames(seconds))}
      className="tabular min-h-11 min-w-11 shrink-0 rounded-md bg-raised px-1.5 text-sm font-semibold hover:bg-line"
    >
      {direction > 0 ? '+' : '\u2212'}
      {String(seconds).replace('.', ',')}
    </button>
  );
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block truncate text-sm text-muted">
        {label}
      </label>
      <div className="flex gap-1">
        {steps.toReversed().map((seconds) => nudge(seconds, -1))}
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          enterKeyHint="done"
          placeholder={es.time.hint}
          value={draft ?? formatEditable(frames)}
          onFocus={(event) => event.target.select()}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
          className="tabular min-h-11 w-full min-w-0 flex-1 rounded-md border border-line bg-bg px-1 text-center text-base font-semibold"
        />
        {steps.map((seconds) => nudge(seconds, 1))}
      </div>
    </div>
  );
}
