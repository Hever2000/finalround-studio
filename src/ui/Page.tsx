import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { es } from '@/core/i18n';
import { BackIcon } from './icons';

/** Márgenes de una pantalla común. El editor ocupa todo el ancho y no la usa. */
export function Page({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-5xl min-w-0 pt-[calc(env(safe-area-inset-top)+1.5rem)] pr-[calc(env(safe-area-inset-right)+1.25rem)] pb-[calc(env(safe-area-inset-bottom)+2rem)] pl-[calc(env(safe-area-inset-left)+1.25rem)] lg:px-10 lg:pt-10">
      {children}
    </div>
  );
}

interface PageHeaderProps {
  title: string;
  /** Ruta del nivel superior, para pantallas internas. */
  backTo?: string;
  meta?: ReactNode;
  actions?: ReactNode;
}

export function PageHeader({ title, backTo, meta, actions }: PageHeaderProps) {
  return (
    <header className="mb-6">
      {backTo && (
        <Link to={backTo} viewTransition className="-ml-2 mb-1 inline-flex min-h-11 items-center gap-1 pr-3 text-sm text-muted hover:text-text">
          <BackIcon className="size-5" />
          {es.common.back}
        </Link>
      )}
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h1 className="font-display text-4xl leading-none font-extrabold tracking-tight text-balance break-words lg:text-5xl">{title}</h1>
          {meta && <div className="mt-1 text-sm text-muted">{meta}</div>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}

interface EmptyStateProps {
  title: string;
  body: string;
  action?: ReactNode;
  art?: ReactNode;
}

export function EmptyState({ title, body, action, art }: EmptyStateProps) {
  return (
    <section className="max-w-md py-8">
      {art && <div className="mb-5 text-muted">{art}</div>}
      <h2 className="font-display text-2xl leading-tight font-bold text-balance">{title}</h2>
      <p className="mt-2 text-muted">{body}</p>
      {action && <div className="mt-5">{action}</div>}
    </section>
  );
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-1 flex min-h-11 items-center justify-between gap-3">
      <h2 className="font-display text-xl font-bold">{children}</h2>
      {action}
    </div>
  );
}
