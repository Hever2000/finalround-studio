import { useState } from 'react';
import { canShareFile, downloadFile, estimateExportSize, MP3_QUALITIES, shareFile, WAV_QUALITIES, type ExportErrorCode, type Mp3Quality, type WavQuality } from '@/core/export';
import { es } from '@/core/i18n';
import { formatTime } from '@/domain/format';
import { soloProject } from '@/domain/operations';
import type { Project, Source, SourceAnalysis } from '@/domain/project';
import { layoutProject } from '@/domain/timeline';
import { formatBytes } from '@/features/projects';
import { Button } from '@/ui/Button';
import { TextField } from '@/ui/Field';
import { DownloadIcon, ShareIcon } from '@/ui/icons';
import { Segmented } from '@/ui/Segmented';
import { Sheet } from '@/ui/Sheet';
import { FilePlayer } from './FilePlayer';
import { useExport, type ExportState } from './useExport';

interface ExportSheetProps {
  project: Project;
  sources: readonly Source[];
  analyses: readonly SourceAnalysis[];
  /** El fragmento elegido en el editor, si hay. */
  clipId: string | null;
  onClose: () => void;
}

const FORMATS = [
  { value: 'mp3', text: 'MP3' },
  { value: 'wav', text: 'WAV' },
] as const;
const MP3_OPTIONS = MP3_QUALITIES.map((value) => ({ value: String(value), text: es.export.kbps(value) }));
const WAV_OPTIONS = WAV_QUALITIES.map((value) => ({ value: String(value), text: es.export.bits(value) }));

export function ExportSheet({ project, sources, analyses, clipId, onClose }: ExportSheetProps) {
  const { state, start, cancel, reset } = useExport();
  const [part, setPart] = useState<'whole' | 'block'>('whole');
  const [format, setFormat] = useState<'mp3' | 'wav'>('mp3');
  const [mp3Quality, setMp3Quality] = useState<Mp3Quality>(320);
  const [wavQuality, setWavQuality] = useState<WavQuality>(16);
  const [typedName, setTypedName] = useState<string | null>(null);

  const onlyClipId = part === 'block' && clipId ? clipId : undefined;
  // Con el mismo nombre, un bloque se confundiría con la pieza entera o la pisaría.
  const suggestedName = onlyClipId ? es.export.blockName(project.name, project.clips.findIndex(({ id }) => id === onlyClipId) + 1) : project.name;
  const fileName = typedName ?? suggestedName;
  const frames = layoutProject(onlyClipId ? soloProject(project, onlyClipId) : project).total;
  const target = format === 'mp3' ? ({ format, quality: mp3Quality } as const) : ({ format, quality: wavQuality } as const);
  const run = () => void start({ ...target, project, sources, analyses, onlyClipId, fileName });

  if (state.step === 'working') return <Working progress={state.progress} onCancel={cancel} />;
  if (state.step === 'done') return <Done result={state} onAgain={reset} onClose={onClose} />;
  if (state.step === 'failed') return <Failed code={state.code} onRetry={run} onBack={reset} onClose={onClose} />;

  return (
    <Sheet
      title={es.export.title}
      onClose={onClose}
      footer={
        <Button onClick={run} className="min-h-13 w-full text-base">
          {es.export.start}
        </Button>
      }
    >
      <div className="space-y-4">
        {clipId && (
          <Segmented
            label={es.export.what}
            className="bg-bg"
            value={part}
            onChange={setPart}
            options={[
              { value: 'whole', text: es.export.whole },
              { value: 'block', text: es.export.block },
            ]}
          />
        )}
        <div>
          <Segmented label={es.export.format} className="bg-bg" options={FORMATS} value={format} onChange={setFormat} />
          <p className="mt-2 text-sm text-muted">{es.export[format]}</p>
        </div>
        <div>
          <p className="mb-1.5 text-sm font-medium text-muted">{es.export.quality}</p>
          {format === 'mp3' ? (
            <Segmented label={es.export.quality} className="bg-bg text-sm" options={MP3_OPTIONS} value={String(mp3Quality)} onChange={(value) => setMp3Quality(Number(value) as Mp3Quality)} />
          ) : (
            <Segmented label={es.export.quality} className="bg-bg text-sm" options={WAV_OPTIONS} value={String(wavQuality)} onChange={(value) => setWavQuality(Number(value) as WavQuality)} />
          )}
        </div>
        <TextField label={es.export.fileName} value={fileName} maxLength={100} enterKeyHint="done" onChange={(event) => setTypedName(event.target.value)} />
        <p className="tabular text-sm">{es.export.summary(formatTime(frames), formatBytes(estimateExportSize(frames, target.format, target.quality)))}</p>
      </div>
    </Sheet>
  );
}

function Working({ progress, onCancel }: { progress: number; onCancel: () => void }) {
  const percent = Math.floor(progress * 100);
  return (
    <Sheet
      title={es.export.working}
      onClose={onCancel}
      keepOnBackdrop
      keepOnEscape
      footer={
        <Button variant="secondary" onClick={onCancel} className="w-full">
          {es.common.cancel}
        </Button>
      }
    >
      <p className="tabular font-display text-6xl leading-none font-extrabold">{es.export.percent(percent)}</p>
      <progress className="progress mt-4 block" aria-label={es.export.working} value={progress} max={1} />
      {/* De a cuartos: anunciar cada número taparía todo lo demás. */}
      <p role="status" className="sr-only">
        {es.export.percent(Math.floor(percent / 25) * 25)}
      </p>
      <p className="mt-3 text-sm text-muted">{es.export.workingHint}</p>
    </Sheet>
  );
}

function Done({ result, onAgain, onClose }: { result: Extract<ExportState, { step: 'done' }>; onAgain: () => void; onClose: () => void }) {
  const { file, url, frames } = result;
  const canShare = canShareFile(file);
  const [hasShareFailed, setHasShareFailed] = useState(false);
  // Directo desde el toque: después de esperar algo, el sistema no abre el menú.
  const share = () => {
    setHasShareFailed(false);
    void shareFile(file).catch(() => setHasShareFailed(true));
  };
  return (
    <Sheet title={es.export.ready} onClose={onClose} keepOnBackdrop>
      <p className="font-medium break-words">{file.name}</p>
      <p className="tabular mb-4 text-sm text-muted">{es.export.result(formatBytes(file.size), formatTime(frames))}</p>
      <FilePlayer url={url} frames={frames} />
      <div className="mt-5 flex flex-col gap-2">
        {canShare && (
          <Button icon={<ShareIcon />} onClick={share} className="min-h-13 text-base">
            {es.export.share}
          </Button>
        )}
        {hasShareFailed && (
          <p role="alert" className="text-sm text-muted">
            {es.export.shareFailed}
          </p>
        )}
        <Button variant={canShare ? 'secondary' : 'primary'} icon={<DownloadIcon />} onClick={() => downloadFile(file)} className="min-h-13 text-base">
          {es.export.download}
        </Button>
        <Button variant="plain" onClick={onAgain}>
          {es.export.again}
        </Button>
      </div>
    </Sheet>
  );
}

function Failed({ code, onRetry, onBack, onClose }: { code: ExportErrorCode; onRetry: () => void; onBack: () => void; onClose: () => void }) {
  return (
    <Sheet
      title={es.export.failedTitle}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onBack}>
            {es.common.back}
          </Button>
          <Button onClick={onRetry}>{es.export.retry}</Button>
        </>
      }
    >
      <p role="alert" className="text-muted">
        {es.export.failures[code]}
      </p>
    </Sheet>
  );
}
