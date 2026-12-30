import { useEffect, useRef, useState } from 'react';
import { es } from '@/core/i18n';
import { formatTime } from '@/domain/format';
import { framesToSeconds, secondsToFrames } from '@/domain/project';
import { PauseIcon, PlayIcon } from '@/ui/icons';
import { Range } from '@/ui/Range';

const clock = (seconds: number): string => formatTime(secondsToFrames(seconds));

/** Reproduce el archivo ya creado, no el proyecto: es exactamente lo que se va a compartir. */
export function FilePlayer({ url, frames }: { url: string; frames: number }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const duration = framesToSeconds(frames);
  /** Dónde estaba al apoyar el dedo, y si llegó a moverlo. */
  const gesture = useRef({ from: 0, hasMoved: false });

  useEffect(() => {
    if (!isPlaying) return;
    // `timeupdate` llega cuatro veces por segundo: el control avanzaría a saltos.
    let frame = 0;
    const tick = () => {
      setSeconds(audio.current?.currentTime ?? 0);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [isPlaying]);

  const seek = (value: number) => {
    if (audio.current) audio.current.currentTime = value;
    setSeconds(value);
  };

  const toggle = () => {
    const element = audio.current;
    if (!element) return;
    if (element.paused) void element.play().catch(() => setIsPlaying(false));
    else element.pause();
  };

  return (
    <div className="flex items-center gap-3 rounded-xl bg-raised/60 py-2 pr-4 pl-2">
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <audio
        ref={audio}
        src={url}
        preload="metadata"
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => {
          setIsPlaying(false);
          setSeconds(0);
        }}
      />
      <button type="button" aria-label={isPlaying ? es.export.pause : es.export.play} onClick={toggle} className="grid size-14 shrink-0 place-items-center rounded-full bg-action text-on-action">
        {isPlaying ? <PauseIcon className="size-7" /> : <PlayIcon className="size-7" />}
      </button>
      <div className="min-w-0 flex-1">
        <Range
          label={es.export.player}
          value={Math.min(seconds, duration)}
          max={duration}
          step={0.1}
          valueText={es.editor.playheadValue(clock(seconds), clock(duration))}
          onStart={() => {
            gesture.current = { from: audio.current?.currentTime ?? 0, hasMoved: false };
          }}
          onChange={(value) => {
            gesture.current.hasMoved = true;
            seek(value);
          }}
          onCancel={() => {
            if (gesture.current.hasMoved) seek(gesture.current.from);
          }}
          className="h-11"
        />
        <p className="tabular flex justify-between text-xs text-muted">
          <span>{clock(seconds)}</span>
          <span>{clock(duration)}</span>
        </p>
      </div>
    </div>
  );
}
