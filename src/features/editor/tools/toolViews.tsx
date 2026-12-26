import type { ReactNode } from 'react';
import { es } from '@/core/i18n';
import {
  AddSongIcon,
  DuplicateIcon,
  FadeIcon,
  KeepIcon,
  LoopIcon,
  MuteIcon,
  NormalizeIcon,
  OrderIcon,
  PitchIcon,
  ScissorsIcon,
  SlidersIcon,
  SpeedIcon,
  TransitionIcon,
  TrashIcon,
  TrimIcon,
  VolumeIcon,
} from '@/ui/icons';
import type { EditorTool } from './toolList';

/** Cómo se muestra cada herramienta, en la barra y en «Más». */
export const TOOL_ICONS: Record<EditorTool, ReactNode> = {
  add: <AddSongIcon />,
  order: <OrderIcon />,
  master: <SlidersIcon />,
  masterFades: <FadeIcon />,
  normalize: <NormalizeIcon />,
  split: <ScissorsIcon />,
  volume: <VolumeIcon />,
  speed: <SpeedIcon />,
  pitch: <PitchIcon />,
  fades: <FadeIcon />,
  mute: <MuteIcon />,
  loop: <LoopIcon />,
  duplicate: <DuplicateIcon />,
  trim: <TrimIcon />,
  transition: <TransitionIcon />,
  delete: <TrashIcon />,
  keep: <KeepIcon />,
};

export const toolLabel = (tool: EditorTool): string => es.tools[tool];
