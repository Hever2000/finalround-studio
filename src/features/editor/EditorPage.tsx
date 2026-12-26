import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { es } from '@/core/i18n';
import { Button, buttonClass } from '@/ui/Button';
import { EmptyState, Page } from '@/ui/Page';
import { Editor } from './Editor';
import { EditorContext, type EditorSession } from './model/context';
import { closeSession, openEditor, type OpenResult } from './openEditor';

type LoadState = OpenResult | { status: 'loading' | 'failed' };

export function EditorPage() {
  const { id = '' } = useParams();
  const [attempt, setAttempt] = useState(1);
  // Otro proyecto es otro editor, sin nada del anterior.
  return <EditorLoader key={`${id}:${attempt}`} id={id} onRetry={() => setAttempt(attempt + 1)} />;
}

function EditorLoader({ id, onRetry }: { id: string; onRetry: () => void }) {
  const [state, setState] = useState<LoadState>({ status: 'loading' });

  useEffect(() => {
    const closing = new AbortController();
    let session: EditorSession | null = null;
    openEditor(id, closing.signal)
      .then((result) => {
        session = result.status === 'ready' ? result.session : null;
        if (!closing.signal.aborted) setState(result);
        else if (session) void closeSession(session);
      })
      .catch(() => {
        if (!closing.signal.aborted) setState({ status: 'failed' });
      });
    return () => {
      closing.abort();
      if (session) void closeSession(session);
    };
  }, [id]);

  if (state.status === 'ready') {
    return (
      <EditorContext value={state.session}>
        <Editor />
      </EditorContext>
    );
  }
  if (state.status === 'loading') {
    return (
      <p role="status" className="sr-only">
        {es.editor.loading}
      </p>
    );
  }
  if (state.status === 'busy') {
    return (
      <Page>
        <EmptyState
          title={es.editor.busyTitle}
          body={es.editor.busyBody}
          action={
            <div className="flex flex-wrap gap-2">
              <Button onClick={onRetry}>{es.editor.retry}</Button>
              <Link to="/" className={buttonClass('secondary')}>
                {es.editor.toHome}
              </Link>
            </div>
          }
        />
      </Page>
    );
  }
  const isMissing = state.status === 'missing';
  return (
    <Page>
      <EmptyState
        title={isMissing ? es.editor.notFoundTitle : es.editor.loadErrorTitle}
        body={isMissing ? es.editor.notFoundBody : es.editor.loadErrorBody}
        action={
          <Link to="/" className={buttonClass()}>
            {es.editor.toHome}
          </Link>
        }
      />
    </Page>
  );
}
