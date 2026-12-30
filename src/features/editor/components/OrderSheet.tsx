import { useMemo, useState, type ReactNode } from 'react';
import { es } from '@/core/i18n';
import { formatTime } from '@/domain/format';
import { moveClip, updateClip } from '@/domain/operations';
import { framesToSeconds, LIMITS, type Project } from '@/domain/project';
import type { LayoutItem } from '@/domain/timeline';
import { MiniWaveform } from '@/features/waveform';
import { Button, IconButton } from '@/ui/Button';
import { AddSongIcon, TrashIcon, UndoIcon, VolumeIcon } from '@/ui/icons';
import { Sheet } from '@/ui/Sheet';
import { SortableList } from '@/ui/SortableList';
import { Stepper } from '@/ui/Stepper';
import { formatDb, formatLength, formatRepeat, formatSeconds, formatSpeed } from '../format';
import { useController, useEditor, useLayout, useProject } from '../model/context';
import { jointKind } from '../waveform/Joints';

interface OrderSheetProps {
  onAdd: () => void;
  onClose: () => void;
}

export function OrderSheet({ onAdd, onClose }: OrderSheetProps) {
  const controller = useController();
  const sources = useEditor((state) => state.sources);
  const { items } = useLayout();
  const [openVolume, setOpenVolume] = useState<string | null>(null);
  // Cómo quedó al eliminar: con cualquier otro cambio, deshacer ya no sería eso.
  const [afterRemoval, setAfterRemoval] = useState<Project | null>(null);
  const project = useProject();
  const isJustRemoved = project === afterRemoval;
  const entries = items.map((item) => ({ id: item.clip.id, title: sources[item.clip.sourceId]?.name ?? '', item }));

  return (
    <Sheet
      title={es.order.title}
      onClose={onClose}
      footer={
        <>
          {/* El aviso de siempre quedaría detrás del panel. */}
          <p role="status" className={isJustRemoved ? 'min-w-0 flex-1 self-center text-sm' : 'absolute'}>
            {isJustRemoved && es.editor.fragmentDeleted}
          </p>
          {isJustRemoved && (
            <Button variant="secondary" icon={<UndoIcon />} onClick={() => controller.undo()}>
              {es.editor.undo}
            </Button>
          )}
          <Button variant="secondary" icon={<AddSongIcon />} onClick={onAdd} className="w-full">
            {es.order.add}
          </Button>
        </>
      }
    >
      {entries.length === 0 && <p className="text-muted">{es.order.empty}</p>}
      <SortableList entries={entries} onMove={(from, to) => controller.edit((current) => moveClip(current, current.clips[from]!.id, to))}>
        {({ id, title, item }, handle) => (
          <>
            {/* Antes del primero no hay unión, pero puede haber silencio. */}
            {(item.index > 0 || item.gap > 0) && (
              <button
                type="button"
                className="ml-11 min-h-11 text-left text-sm text-muted hover:text-text"
                onClick={() => {
                  if (item.index > 0) controller.openTransition(id);
                  else {
                    controller.selectClip(id);
                    controller.openPanel('trim');
                  }
                  onClose();
                }}
              >
                {item.index > 0 ? es.order.joint(describeJoint(item)) : es.editor.silence(formatLength(item.gap))}
              </button>
            )}
            <OrderRow
              item={item}
              title={title}
              handle={handle}
              isVolumeOpen={openVolume === id}
              onToggleVolume={() => setOpenVolume(openVolume === id ? null : id)}
              onRemove={() => {
                controller.removeClip(id);
                setAfterRemoval(controller.project);
              }}
            />
          </>
        )}
      </SortableList>
    </Sheet>
  );
}

function describeJoint(item: LayoutItem): string {
  const kind = jointKind(item);
  if (kind === 'silence') return es.order.silence(formatLength(item.gap));
  return kind === 'crossfade' ? es.order.crossfade(formatSeconds(framesToSeconds(item.crossfadeIn))) : es.order.cut;
}

interface OrderRowProps {
  item: LayoutItem;
  title: string;
  handle: ReactNode;
  isVolumeOpen: boolean;
  onToggleVolume: () => void;
  onRemove: () => void;
}

function OrderRow({ item, title, handle, isVolumeOpen, onToggleVolume, onRemove }: OrderRowProps) {
  const controller = useController();
  const project = useProject();
  const analyses = useEditor((state) => state.analyses);
  const { clip, length } = item;
  const alone = useMemo((): Project => ({ ...project, clips: [{ ...clip, gap: 0 }] }), [project, clip]);
  const details = [
    formatTime(length),
    clip.repeat > 1 ? formatRepeat(clip.repeat) : '',
    clip.speed === 1 ? '' : formatSpeed(clip.speed),
    clip.gainDb === 0 ? '' : formatDb(clip.gainDb),
    clip.muted ? es.editor.mutedBadge : '',
  ];
  return (
    <div className="rounded-md bg-raised/45 py-1">
      <div className="flex items-center gap-1">
        {handle}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{title}</p>
          <MiniWaveform project={alone} analyses={analyses} className="h-6" />
          <p className="tabular flex flex-wrap gap-x-3 text-xs text-muted">
            {details.filter(Boolean).map((detail) => (
              <span key={detail}>{detail}</span>
            ))}
          </p>
        </div>
        <IconButton label={es.order.volume(title)} aria-expanded={isVolumeOpen} onClick={onToggleVolume} className={isVolumeOpen ? 'bg-raised' : ''}>
          <VolumeIcon className="size-5" />
        </IconButton>
        <IconButton label={es.order.remove(title)} onClick={onRemove}>
          <TrashIcon className="size-5" />
        </IconButton>
      </div>
      {isVolumeOpen && (
        <div className="px-4">
          <Stepper
            label={es.tools.volume}
            {...LIMITS.gainDb}
            step={1}
            value={clip.gainDb}
            resetTo={0}
            format={formatDb}
            onChange={(gainDb) => controller.preview((current) => updateClip(current, clip.id, { gainDb }))}
            onCommit={() => controller.commit()}
            onCancel={() => controller.cancelPreview()}
          />
        </div>
      )}
    </div>
  );
}
