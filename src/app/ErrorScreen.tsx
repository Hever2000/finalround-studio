import { Link } from 'react-router';
import { es } from '@/core/i18n';
import { Button, buttonClass } from '@/ui/Button';
import { EmptyState, Page } from '@/ui/Page';

export function ErrorScreen({ kind = 'unexpected' }: { kind?: 'unexpected' | 'storage' }) {
  const isStorage = kind === 'storage';
  return (
    <main className="mx-auto grid min-h-dvh max-w-md content-center px-5">
      <EmptyState
        title={isStorage ? es.errors.storageTitle : es.errors.title}
        body={isStorage ? es.errors.storageBody : es.errors.body}
        action={<Button onClick={() => window.location.reload()}>{es.errors.reload}</Button>}
      />
    </main>
  );
}

export function NotFoundPage() {
  return (
    <Page>
      <EmptyState
        title={es.errors.notFoundTitle}
        body={es.errors.notFoundBody}
        action={
          <Link to="/" className={buttonClass()}>
            {es.errors.goHome}
          </Link>
        }
      />
    </Page>
  );
}
