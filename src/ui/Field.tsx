import { useId, type InputHTMLAttributes } from 'react';

/** La etiqueta no envuelve al control: si no, el nombre accesible incluiría su valor. */
export function TextField({ label, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-muted">
        {label}
      </label>
      <input type="text" autoComplete="off" {...props} id={id} className="min-h-11 w-full rounded-md border border-line bg-bg px-3 text-base text-text" />
    </div>
  );
}
