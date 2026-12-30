import { useState } from 'react';
import { useBlocker } from 'react-router';
import { es } from '@/core/i18n';
import { jobsStore } from '@/core/jobs';
import { ConfirmSheet } from '@/ui/Sheet';
import { useSession } from '../model/context';
import type { EditorSession } from '../model/context';

/** Qué se perdería al salir ahora. Vacío si no se pierde nada. */
export function leaveRisks({ controller, imports }: EditorSession): string[] {
  const { save } = controller.store.getState();
  return [
    ...(save === 'failed' || save === 'full' ? [es.editor.leaveUnsaved] : []),
    ...(imports.isBusy ? [es.editor.leaveImporting] : []),
    ...(jobsStore.getState().export > 0 ? [es.editor.leaveExporting] : []),
  ];
}

/** Pregunta antes de salir si algo se pierde, también con el botón Atrás del navegador. */
export function LeaveGuard() {
  const session = useSession();
  const blocker = useBlocker(({ currentLocation, nextLocation }) => currentLocation.pathname !== nextLocation.pathname && leaveRisks(session).length > 0);
  if (blocker.state !== 'blocked') return null;
  return <LeaveSheet onLeave={() => blocker.proceed()} onStay={() => blocker.reset()} />;
}

function LeaveSheet({ onLeave, onStay }: { onLeave: () => void; onStay: () => void }) {
  const session = useSession();
  // Fijo: si la importación termina mientras se lee, el texto no puede quedar vacío.
  const [risks] = useState(() => leaveRisks(session));
  return <ConfirmSheet title={es.editor.leaveTitle} body={risks.join(' ')} confirmLabel={es.editor.leave} dismissLabel={es.editor.stay} onConfirm={onLeave} onClose={onStay} />;
}
