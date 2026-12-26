const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const relative = new Intl.RelativeTimeFormat('es', { numeric: 'auto' });
const absolute = new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'long' });
const withYear = new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'long', year: 'numeric' });

const startOfDay = (time: number): number => new Date(time).setHours(0, 0, 0, 0);

/** «hace 5 minutos», «ayer», «12 de marzo». */
export function relativeDate(time: number, now = Date.now()): string {
  const elapsed = now - time;
  // Por días de calendario: anoche es ayer aunque hayan pasado tres horas.
  const days = Math.round((startOfDay(now) - startOfDay(time)) / DAY);
  if (elapsed < MINUTE) return 'recién';
  if (elapsed < HOUR) return relative.format(-Math.floor(elapsed / MINUTE), 'minute');
  if (days === 0) return relative.format(-Math.floor(elapsed / HOUR), 'hour');
  if (days < 7) return relative.format(-days, 'day');
  return (new Date(time).getFullYear() === new Date(now).getFullYear() ? absolute : withYear).format(time);
}
