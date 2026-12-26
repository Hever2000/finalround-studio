import { useEffect, useRef, type RefObject } from 'react';
import { useStore } from 'zustand';
import { themeStore } from '@/core/theme';
import { paletteOf, prepareCanvas, type WavePalette } from './canvas';

type Draw = (context: CanvasRenderingContext2D, width: number, height: number, palette: WavePalette) => void;

/** Lienzo que ocupa su lugar en la página y se vuelve a dibujar si cambia `draw`, el tamaño o el tema. */
export function useCanvas(draw: Draw): RefObject<HTMLCanvasElement | null> {
  const ref = useRef<HTMLCanvasElement>(null);
  const theme = useStore(themeStore, (state) => state.theme);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const palette = paletteOf(theme);
    const paint = () => {
      const { clientWidth: width, clientHeight: height } = canvas;
      const context = prepareCanvas(canvas, width, height);
      if (context) draw(context, width, height, palette);
    };
    const observer = new ResizeObserver(paint);
    observer.observe(canvas);
    paint();
    return () => observer.disconnect();
  }, [draw, theme]);
  return ref;
}
