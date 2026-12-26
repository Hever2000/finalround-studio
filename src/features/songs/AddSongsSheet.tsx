import { useState } from 'react';
import { es } from '@/core/i18n';
import type { Source } from '@/domain/project';
import { Button } from '@/ui/Button';
import { ImportIcon } from '@/ui/icons';
import { Sheet } from '@/ui/Sheet';
import { SongList } from './SongList';
import { chosenSources, useSongs } from './useSongs';

interface AddSongsSheetProps {
  onAdd: (sources: Source[]) => void;
  /** Dentro del toque: el navegador no abre el selector de archivos fuera de él. */
  onImport: () => void;
  onClose: () => void;
}

/** Suma canciones a un proyecto: de las guardadas o del dispositivo. */
export function AddSongsSheet({ onAdd, onImport, onClose }: AddSongsSheetProps) {
  const library = useSongs();
  const [chosen, setChosen] = useState<string[]>([]);
  const selected = chosenSources(library?.songs ?? [], chosen);
  return (
    <Sheet
      title={es.songs.addTitle}
      onClose={onClose}
      footer={
        <Button disabled={selected.length === 0} onClick={() => onAdd(selected)} className="min-h-12 flex-1">
          {es.songs.add(selected.length)}
        </Button>
      }
    >
      <Button variant="secondary" icon={<ImportIcon />} onClick={onImport} className="min-h-12 w-full">
        {es.songs.fromDevice}
      </Button>
      <h3 className="mt-5 mb-1 font-semibold">{es.songs.title}</h3>
      {library && <SongList songs={library.songs} analyses={library.analyses} chosen={chosen} onChoose={setChosen} />}
    </Sheet>
  );
}
