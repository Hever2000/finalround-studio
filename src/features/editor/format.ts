import { formatTime, formatTimePrecise } from '@/domain/format';
import { framesToSeconds, secondsToFrames } from '@/domain/project';

const decimal = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 });
const MINUS = '\u2212';

const signed = (value: number): string => (value > 0 ? `+${decimal.format(value)}` : value < 0 ? `${MINUS}${decimal.format(-value)}` : '0');

export const formatSpeed = (speed: number): string => `${decimal.format(speed)}×`;
export const formatDb = (db: number): string => (db === 0 ? '0 dB' : `${signed(db)} dB`);
export const formatSemitones = (semitones: number): string => signed(semitones);
export const formatRepeat = (times: number): string => `×${times}`;
export const formatSeconds = (seconds: number): string => `${decimal.format(seconds)} s`;

/** Cuánto dura un silencio o un fragmento: con décimas mientras se cuenta en segundos. */
export const formatLength = (frames: number): string => (frames < secondsToFrames(60) ? formatSeconds(Math.round(framesToSeconds(frames) * 10) / 10) : formatTime(frames));

/** Tiempo editable: los décimos importan al ajustar un corte. */
export const formatEditable = formatTimePrecise;
