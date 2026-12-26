import { useState } from 'react';
import { es } from '@/core/i18n';
import { removeSong } from '@/core/storage';
import { PlusIcon, TrashIcon } from '@/ui/icons';
import { ConfirmSheet, Sheet, SheetAction } from '@/ui/Sheet';
import { showToast } from '@/ui/toast';
import type { Song } from './useSongs';

interface SongActionsProps {
  song: Song;
  onCreate: () => void;
  onClose: () => void;
}

async function remove({ source }: Song): Promise<void> {
  try {
    const { busy } = await removeSong(source.id);
    showToast(busy.length > 0 ? es.songs.busy(busy) : es.songs.deleted);
  } catch {
    showToast(es.projects.failed);
  }
}

export function SongActions({ song, onCreate, onClose }: SongActionsProps) {
  const [isDeleting, setIsDeleting] = useState(false);
  const { source, isMissing, projects } = song;
  if (isDeleting) {
    return (
      <ConfirmSheet
        title={es.projects.deleteTitle(source.name)}
        body={projects.length > 0 ? es.songs.deleteUsed(projects.map(({ name }) => name)) : es.songs.deleteUnused}
        confirmLabel={es.common.delete}
        onClose={onClose}
        onConfirm={() => {
          onClose();
          void remove(song);
        }}
      />
    );
  }
  return (
    <Sheet title={source.name} onClose={onClose}>
      <SheetAction icon={<PlusIcon />} disabled={isMissing} onClick={onCreate}>
        {es.songs.newProject}
      </SheetAction>
      <SheetAction icon={<TrashIcon />} danger onClick={() => setIsDeleting(true)}>
        {es.common.delete}
      </SheetAction>
    </Sheet>
  );
}
