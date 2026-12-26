import { useCallback, useMemo } from 'react';
import type { Project } from '@/domain/project';
import type { Analyses } from './gains';
import { createNormalizer } from './gains';
import { BAR_STEP, drawBars, projectLevels } from './overview';
import { useCanvas } from './useCanvas';

interface MiniWaveformProps {
  project: Project;
  analyses: Analyses;
  className?: string;
}

/** La onda real de un proyecto, en chico. Decorativa: el nombre y la duración van al lado. */
export function MiniWaveform({ project, analyses, className = '' }: MiniWaveformProps) {
  const normalize = useMemo(() => createNormalizer(), []);
  const ref = useCanvas(
    useCallback(
      (context, width, height, palette) => {
        const levels = projectLevels(project, analyses, normalize(project, analyses), Math.floor(width / BAR_STEP));
        drawBars(context, levels, height, palette.wave);
      },
      [project, analyses, normalize],
    ),
  );
  return <canvas ref={ref} aria-hidden="true" className={`block w-full ${className}`} />;
}
