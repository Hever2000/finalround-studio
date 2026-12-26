import { useMemo, useState } from 'react';
import { es } from '@/core/i18n';
import { formatTime } from '@/domain/format';
import { createClip, createProject } from '@/domain/operations';
import type { Source } from '@/domain/project';
import { MiniWaveform, type Analyses } from '@/features/waveform';
import { IconButton } from '@/ui/Button';
import { MoreIcon } from '@/ui/icons';
import { filterSongs, toggleSong, type Song } from './useSongs';

/** Con menos, se encuentran más rápido mirando. */
const FILTER_FROM = 9;

interface SongListProps {
  songs: readonly Song[];
  analyses: Analyses;
  /** Las elegidas, en el orden en que van a quedar. */
  chosen: readonly string[];
  onChoose: (chosen: string[]) => void;
  /** Lo que sigue a la duración. */
  detail?: (song: Song) => string;
  /** Con esto, cada canción tiene un botón para ver sus opciones. */
  onOpen?: (song: Song) => void;
  className?: string;
}

/** Canciones guardadas, para elegir una o varias. */
export function SongList({ songs, analyses, chosen, onChoose, detail, onOpen, className = '' }: SongListProps) {
  const [query, setQuery] = useState('');
  const shown = filterSongs(songs, query);
  return (
    <>
      {songs.length >= FILTER_FROM && (
        <input
          type="search"
          aria-label={es.songs.filter}
          placeholder={es.songs.filter}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="mb-2 min-h-11 w-full rounded-md border border-line bg-bg px-3 text-base sm:max-w-md"
        />
      )}
      {shown.length === 0 && <p className="py-3 text-muted">{es.songs.noMatches}</p>}
      <ul className={`-mx-3 ${className}`}>
        {shown.map((song) => (
          <li key={song.source.id} className="flex min-w-0 items-center border-b border-line/50">
            <SongRow song={song} analyses={analyses} order={chosen.indexOf(song.source.id) + 1} detail={detail?.(song)} onToggle={() => onChoose(toggleSong(chosen, song.source.id))} />
            {onOpen && (
              <IconButton label={es.projects.actions(song.source.name)} onClick={() => onOpen(song)}>
                <MoreIcon />
              </IconButton>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

interface SongRowProps {
  song: Song;
  analyses: Analyses;
  /** Desde 1. En 0, no está elegida. */
  order: number;
  detail?: string | undefined;
  onToggle: () => void;
}

function SongRow({ song: { source, isMissing }, analyses, order, detail, onToggle }: SongRowProps) {
  const isChosen = order > 0;
  return (
    <label className={`flex min-w-0 flex-1 items-center gap-3 rounded-md px-3 py-2.5 has-focus-visible:outline-2 has-focus-visible:outline-text ${isMissing ? '' : 'cursor-pointer hover:bg-raised/60'}`}>
      <input type="checkbox" aria-label={source.name} checked={isChosen} disabled={isMissing} onChange={onToggle} className="sr-only" />
      {/* El número dice en qué orden van a quedar. */}
      <span
        aria-hidden="true"
        className={`tabular grid size-6 shrink-0 place-items-center rounded-full border-2 text-sm font-bold ${isChosen ? 'border-action bg-action text-on-action' : 'border-line'} ${isMissing ? 'opacity-35' : ''}`}
      >
        {isChosen && order}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 truncate font-semibold">{source.name}</span>
          <span className="tabular shrink-0 text-sm text-muted">{formatTime(source.frames)}</span>
        </span>
        {isMissing ? (
          <span className="mt-0.5 block text-sm text-muted">{es.songs.missing}</span>
        ) : (
          <>
            <SongWaveform source={source} analyses={analyses} />
            {detail && <span className="mt-0.5 block text-xs text-muted">{detail}</span>}
          </>
        )}
      </span>
    </label>
  );
}

function SongWaveform({ source, analyses }: { source: Source; analyses: Analyses }) {
  const project = useMemo(() => ({ ...createProject(source.name), clips: [createClip(source)] }), [source]);
  return <MiniWaveform project={project} analyses={analyses} className="mt-1 h-7" />;
}
