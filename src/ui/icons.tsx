import type { ReactNode, SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

/** Trazos propios sobre una grilla de 24 px. Decorativos: el texto va en el botón. */
function icon(content: ReactNode, filled = false) {
  return function Icon(props: IconProps) {
    return (
      <svg
        viewBox="0 0 24 24"
        width="24"
        height="24"
        aria-hidden="true"
        focusable="false"
        fill={filled ? 'currentColor' : 'none'}
        stroke={filled ? 'none' : 'currentColor'}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        {...props}
      >
        {content}
      </svg>
    );
  };
}

// Navegación y acciones generales
export const HomeIcon = icon(<path d="M4 11 12 4l8 7v8.5h-5.5V14h-5v5.5H4Z" />);
export const BackIcon = icon(<path d="M14.5 5 7.5 12l7 7" />);
export const ForwardIcon = icon(<path d="m9.5 5 7 7-7 7" />);
export const DownIcon = icon(<path d="m5 9 7 7 7-7" />);
export const CloseIcon = icon(<path d="m6 6 12 12M18 6 6 18" />);
export const PlusIcon = icon(<path d="M12 5v14M5 12h14" />);
export const MinusIcon = icon(<path d="M5 12h14" />);
export const CheckIcon = icon(<path d="m5 12.5 4.5 4.5L19 7.5" />);
export const MoreIcon = icon(<path d="M5 10.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4ZM12 10.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4ZM19 10.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4Z" />, true);
export const GripIcon = icon(<path d="M5 9h14M5 15h14" />);
export const EditIcon = icon(<path d="m5 19 .8-3.6L16 5.2l2.8 2.8L8.6 18.2ZM13.5 7.7l2.8 2.8" />);
export const TrashIcon = icon(<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10.5 10.5v5.5M13.5 10.5v5.5" />);
export const AlertIcon = icon(<path d="M12 4.5 3.5 19h17ZM12 10v4M12 16.5h.01" />);
export const InfoIcon = icon(
  <>
    <circle cx="12" cy="12" r="8" />
    <path d="M12 11.5V16M12 8.2h.01" />
  </>,
);
export const FolderIcon = icon(<path d="M3.5 18.5v-13H9l2 2.5h9.5v10.5Z" />);
export const MusicIcon = icon(
  <>
    <path d="M9 17.5V5.5l10-2v12" />
    <circle cx="6.5" cy="17.5" r="2.5" />
    <circle cx="16.5" cy="15.5" r="2.5" />
  </>,
);
/** Entra a la app: la flecha cae dentro de la bandeja. */
export const ImportIcon = icon(<path d="M12 3.5v10.5M8 10l4 4 4-4M4 14v5.5h16V14" />);
/** Baja al dispositivo. */
export const DownloadIcon = icon(<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M4.5 19.5h15" />);
export const ShareIcon = icon(<path d="M12 14.5V3.5M8 7.5l4-4 4 4M8 10.5H5V20h14v-9.5h-3" />);

// Reproducción
export const PlayIcon = icon(<path d="M7.5 4.6v14.8a.8.8 0 0 0 1.2.7l11.6-7.4a.8.8 0 0 0 0-1.4L8.7 3.9a.8.8 0 0 0-1.2.7Z" />, true);
export const PauseIcon = icon(<path d="M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z" />, true);
export const NextIcon = icon(<path d="M5 5.2v13.6a.7.7 0 0 0 1.1.6L15.5 13v6.5H18v-15h-2.5V11L6.1 4.6A.7.7 0 0 0 5 5.2Z" />, true);
export const PreviousIcon = icon(<path d="M19 5.2v13.6a.7.7 0 0 1-1.1.6L8.5 13v6.5H6v-15h2.5V11l9.4-6.4a.7.7 0 0 1 1.1.6Z" />, true);
export const VolumeIcon = icon(<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5ZM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />);
export const MuteIcon = icon(<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5ZM15.5 9.5l5 5M20.5 9.5l-5 5" />);

// Edición
export const UndoIcon = icon(<path d="M8 4.5 4 8.5l4 4M4.5 8.5H14a5.25 5.25 0 0 1 0 10.5H8.5" />);
export const RedoIcon = icon(<path d="m16 4.5 4 4-4 4M19.5 8.5H10A5.25 5.25 0 0 0 10 19h5.5" />);
export const ScissorsIcon = icon(
  <>
    <circle cx="6.5" cy="6.5" r="2.5" />
    <circle cx="6.5" cy="17.5" r="2.5" />
    <path d="M8.6 7.9 20 16.5M8.6 16.1 20 7.5" />
  </>,
);
export const FadeIcon = icon(<path d="M3.5 18.5 9 6.5h6l5.5 12ZM9 6.5v12M15 6.5v12" />);
export const SpeedIcon = icon(<path d="M5.6 18.5a8.5 8.5 0 1 1 12.8 0M12 13.5l3.8-4.3M12 13.5v0" />);
/** Una nota que sube o baja. */
export const PitchIcon = icon(
  <>
    <path d="M8.5 16.5V4.5l4 2.5" />
    <circle cx="6" cy="16.5" r="2.5" />
    <path d="M17.5 5v14M15 7.5 17.5 5 20 7.5M15 16.5l2.5 2.5 2.5-2.5" />
  </>,
);
export const LoopIcon = icon(<path d="M4.5 11V9.5A2.5 2.5 0 0 1 7 7h12M16.5 4.5 19 7l-2.5 2.5M19.5 13v1.5A2.5 2.5 0 0 1 17 17H5M7.5 14.5 5 17l2.5 2.5" />);
export const DuplicateIcon = icon(<path d="M8.5 8.5h11v11h-11zM15.5 5.5v-1h-11v11h1" />);
/** Una canción baja mientras la otra sube. */
export const TransitionIcon = icon(<path d="M3.5 7H6c5 0 7 10 12 10h2.5M3.5 17H6c5 0 7-10 12-10h2.5" />);
export const OrderIcon = icon(<path d="M7.5 19V5M4.5 8l3-3 3 3M16.5 5v14M13.5 16l3 3 3-3" />);
/** Todas las barras llegan a la misma altura. */
export const NormalizeIcon = icon(<path d="M4 4.5h16M4 19.5h16M8 8.5v7M12 8.5v7M16 8.5v7" />);
export const SlidersIcon = icon(
  <>
    <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
    <circle cx="15" cy="7" r="2" />
    <circle cx="9" cy="17" r="2" />
  </>,
);
export const ZoomInIcon = icon(<path d="M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13ZM15.5 15.5 20 20M10.5 8v5M8 10.5h5" />);
export const ZoomOutIcon = icon(<path d="M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13ZM15.5 15.5 20 20M8 10.5h5" />);

// Edición de fragmentos y ajustes
/** Dos fragmentos que se tocan. */
export const CutIcon = icon(<path d="M4 7.5h5.5v9H4M20 7.5h-5.5v9H20M12 4.5v15" />);
/** Las partes de afuera se descartan. */
export const TrimIcon = icon(<path d="M8 4.5v15M16 4.5v15M8 12h8M3.5 9.5v5M20.5 9.5v5" />);
export const KeepIcon = icon(<path d="M7.5 4.5h-3v15h3M16.5 4.5h3v15h-3M8.5 12l2.5 2.5 4.5-5" />);
export const MoveIcon = icon(<path d="M3.5 12h17M7 8.5 3.5 12 7 15.5M17 8.5l3.5 3.5-3.5 3.5" />);
export const SilenceIcon = icon(<path d="M4 6v12M20 6v12M9 12h.01M12 12h.01M15 12h.01" />);
export const FitIcon = icon(<path d="M3.5 5v14M20.5 5v14M7 12h10M9.5 9.5 7 12l2.5 2.5M14.5 9.5 17 12l-2.5 2.5" />);
export const JumpStartIcon = icon(<path d="M6 5v14M18.5 5.5 9.5 12l9 6.5Z" />);
export const SunIcon = icon(
  <>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" />
  </>,
);
export const MoonIcon = icon(<path d="M19.5 14.2A8 8 0 0 1 9.8 4.5a8 8 0 1 0 9.7 9.7Z" />);
export const AddSongIcon = icon(
  <>
    <path d="M8.5 17.5v-11l7-1.5v3" />
    <circle cx="6" cy="17.5" r="2.5" />
    <path d="M17 12v7M13.5 15.5h7" />
  </>,
);
