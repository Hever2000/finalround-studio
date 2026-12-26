import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useStore } from 'zustand';
import { es } from '@/core/i18n';
import type { Source } from '@/domain/project';
import { DropOverlay, ImportList, ImportQueue, useFileDrop, useFilePicker } from '@/features/import';
import { createSavedProject, formatBytes } from '@/features/projects';
import { Button, IconButton } from '@/ui/Button';
import { CloseIcon, ImportIcon } from '@/ui/icons';
import { EmptyState, Page, PageHeader } from '@/ui/Page';
import { showToast } from '@/ui/toast';
import { SongActions } from './SongActions';
import { SongList } from './SongList';
import { chosenSources, useSongs, type Song } from './useSongs';

/** Fuera de la pantalla: volver al inicio no corta lo que se está importando. */
const imports = new ImportQueue(async () => {});

export function SongsPage() {
  const navigate = useNavigate();
  const library = useSongs();
  const [chosen, setChosen] = useState<string[]>([]);
  const [active, setActive] = useState<Song | null>(null);
  const { input, pick } = useFilePicker((files) => imports.add(files));
  const isDropping = useFileDrop((files) => imports.add(files));
  const isImporting = useStore(imports.store, ({ items }) => items.length > 0);
  const songs = library?.songs ?? [];
  const selected = chosenSources(songs, chosen);

  const createWith = async (sources: readonly Source[]) => {
    try {
      const project = await createSavedProject(sources);
      await navigate(`/editor/${project.id}`, { viewTransition: true });
    } catch {
      showToast(es.projects.failed);
    }
  };
  const importButton = (
    <Button variant={songs.length > 0 ? 'secondary' : 'primary'} icon={<ImportIcon />} onClick={pick}>
      {es.home.importSongs}
    </Button>
  );

  return (
    <Page>
      {input}
      <PageHeader title={es.songs.title} backTo="/" meta={library && songs.length > 0 ? es.songs.summary(songs.length, formatBytes(library.bytes)) : null} actions={songs.length > 0 && importButton} />
      <ImportList queue={imports} />
      {library && songs.length === 0 && !isImporting && <EmptyState title={es.songs.emptyTitle} body={es.songs.emptyBody} action={importButton} />}
      {library && songs.length > 0 && (
        <SongList
          songs={songs}
          analyses={library.analyses}
          chosen={chosen}
          onChoose={setChosen}
          detail={({ bytes, projects }) => es.songs.detail(formatBytes(bytes), projects.length)}
          onOpen={setActive}
          className="grid gap-x-8 lg:grid-cols-2"
        />
      )}
      {selected.length > 0 && (
        <div className="sticky bottom-[calc(env(safe-area-inset-bottom)+1rem)] mt-6 flex items-center gap-2 rounded-xl bg-surface p-2 shadow-[0_0_0_1px_var(--line),0_12px_32px_rgb(0_0_0/0.22)] sm:mx-auto sm:max-w-md">
          <IconButton label={es.common.cancel} onClick={() => setChosen([])}>
            <CloseIcon />
          </IconButton>
          <Button onClick={() => void createWith(selected)} className="min-h-12 flex-1">
            {es.songs.inNewProject}
          </Button>
        </div>
      )}
      {active && <SongActions song={active} onCreate={() => void createWith([active.source])} onClose={() => setActive(null)} />}
      {isDropping && <DropOverlay />}
    </Page>
  );
}
