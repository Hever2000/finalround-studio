interface ChipsProps<T extends string | number> {
  label: string;
  options: readonly { value: T; text: string }[];
  value: T | null;
  onChange: (value: T) => void;
}

/** Valores de un toque. A diferencia de `Segmented`, el valor actual puede no ser ninguno. */
export function Chips<T extends string | number>({ label, options, value, onChange }: ChipsProps<T>) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={`tabular min-h-11 min-w-11 flex-1 rounded-md px-1 text-sm font-semibold ${option.value === value ? 'bg-action text-on-action' : 'bg-raised hover:bg-line'}`}
        >
          {option.text}
        </button>
      ))}
    </div>
  );
}
