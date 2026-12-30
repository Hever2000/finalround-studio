import { useEffect, useState } from 'react';
import { es } from '@/core/i18n';
import { beforeReload } from '@/core/pwa';
import { ExportSheet } from '@/features/export';
import { DropOverlay, ImportList, useFileDrop, useFilePicker } from '@/features/import';
import { RenameSheet } from '@/features/projects';
import { AddSongsSheet, useSongCount } from '@/features/songs';
import { showToast } from '@/ui/toast';
import { EmptyEditor } from './components/EmptyEditor';
import { LeaveGuard } from './components/LeaveGuard';
import { MoreSheet } from './components/MoreSheet';
import { Notices } from './components/Notices';
import { OrderSheet } from './components/OrderSheet';
import { Toolbar } from './components/Toolbar';
import { TopBar } from './components/TopBar';
import { Transport } from './components/Transport';
import { useController, useEditor, useProject, useSession } from './model/context';
import type { EditorController } from './model/EditorController';
import { addSavedSongs } from './openEditor';
import { ActivePanel } from './tools/panels';
import { useToolActions } from './tools/useToolActions';
import { usePanelFocus } from './usePanelFocus';
import { useShortcuts } from './useShortcuts';
import { Overview } from './waveform/Overview';
import { Waveform } from './waveform/Waveform';

type OpenSheet = 'more' | 'order' | 'add' | 'addFromOrder' | 'rename' | 'export';

export function Editor() {
  const { controller, imports } = useSession();
  const project = useProject();
  const panel = useEditor((state) => state.panel);
  const slot = usePanelFocus(panel);
  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  const { input, pick } = useFilePicker((files) => imports.add(files));
  const isDropping = useFileDrop((files) => imports.add(files));
  const songCount = useSongCount();
  // Sin nada guardado, elegir de la biblioteca sería un paso vacío.
  const pickSongs = (from: 'add' | 'addFromOrder') => (songCount === 0 ? pick() : setSheet(from));
  const runTool = useToolActions({ pickSongs: () => pickSongs('add'), openOrder: () => setSheet('order') });
  const isEmpty = project.clips.length === 0;
  const close = () => setSheet(null);

  useShortcuts(controller);
  useSaveOnLeave(controller);
  usePlaybackErrors(controller);

  const openExport = () => {
    controller.pause();
    setSheet('export');
  };

  return (
    <div data-panel={panel ? 'open' : 'closed'} className="editor flex min-h-0 flex-1 flex-col pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]">
      {input}
      <TopBar onRename={() => setSheet('rename')} onExport={openExport} />
      <Notices />
      <div className="px-5">
        <ImportList queue={imports} />
      </div>
      {isEmpty ? (
        <EmptyEditor hasSongs={songCount !== undefined && songCount > 0} onPick={() => pickSongs('add')} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row short:flex-row">
          {/* Con la letra agrandada no entra todo: se desplaza, en vez de aplastar la onda. */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain lg:pb-2">
            <Overview />
            <Waveform />
            <Transport />
            {/* En el teléfono, el panel abierto toma el lugar de la barra. */}
            <div className={`pb-[env(safe-area-inset-bottom)] ${panel ? 'hidden lg:block short:block' : ''}`}>
              <Toolbar onTool={runTool} onMore={() => setSheet('more')} />
            </div>
          </div>
          {panel && (
            <div ref={slot} className="flex max-h-[46dvh] shrink-0 flex-col bg-surface pb-[env(safe-area-inset-bottom)] cramped:max-h-[42dvh] lg:max-h-none lg:w-96 lg:max-w-3/5 lg:bg-transparent short:max-h-none short:w-76 short:max-w-3/5 short:bg-transparent">
              <ActivePanel />
            </div>
          )}
        </div>
      )}

      {sheet === 'more' && (
        <MoreSheet
          onClose={close}
          onTool={(tool) => {
            close();
            runTool(tool);
          }}
        />
      )}
      {sheet === 'order' && <OrderSheet onClose={close} onAdd={() => pickSongs('addFromOrder')} />}
      {(sheet === 'add' || sheet === 'addFromOrder') && <AddSongs onImport={pick} onClose={() => setSheet(sheet === 'addFromOrder' ? 'order' : null)} />}
      {sheet === 'rename' && <RenameSheet name={project.name} onRename={(name) => controller.rename(name)} onClose={close} />}
      {sheet === 'export' && <EditorExport onClose={close} />}
      <LeaveGuard />
      {isDropping && <DropOverlay />}
    </div>
  );
}

function AddSongs({ onImport, onClose }: { onImport: () => void; onClose: () => void }) {
  const controller = useController();
  return (
    <AddSongsSheet
      onClose={onClose}
      onImport={() => {
        onImport();
        onClose();
      }}
      onAdd={(sources) => {
        void addSavedSongs(controller, sources);
        onClose();
      }}
    />
  );
}

function EditorExport({ onClose }: { onClose: () => void }) {
  const controller = useController();
  const project = useProject();
  const selectedId = useEditor((state) => state.selectedClipId);
  const sources = useEditor((state) => state.sources);
  const analyses = useEditor((state) => state.analyses);
  // El archivo exportado se escucha con otro reproductor: las teclas multimedia son suyas.
  useEffect(() => {
    controller.setMediaKeys(false);
    return () => controller.setMediaKeys(true);
  }, [controller]);
  return <ExportSheet project={project} sources={Object.values(sources)} analyses={Object.values(analyses)} clipId={selectedId} onClose={onClose} />;
}

/** En un teléfono, pasar a otra app puede ser lo último que se ejecute. */
function useSaveOnLeave(controller: EditorController): void {
  useEffect(() => {
    const save = () => controller.saveNow();
    const cancelReload = beforeReload(() => controller.save());
    const saveIfHidden = () => {
      if (document.visibilityState === 'hidden') save();
    };
    window.addEventListener('pagehide', save);
    document.addEventListener('visibilitychange', saveIfHidden);
    return () => {
      cancelReload();
      window.removeEventListener('pagehide', save);
      document.removeEventListener('visibilitychange', saveIfHidden);
    };
  }, [controller]);
}

function usePlaybackErrors(controller: EditorController): void {
  useEffect(
    () =>
      controller.store.subscribe((state, previous) => {
        if (state.status === 'error' && previous.status !== 'error') showToast(es.editor.playError);
      }),
    [controller],
  );
}
