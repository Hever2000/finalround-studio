import { describe, expect, it } from 'vitest';
import { formatTime, formatTimePrecise, parseTime } from '@/domain/format';
import { HISTORY_LIMIT, createHistory, push, redo, replacePresent, undo, type History } from '@/domain/history';
import { renameProject } from '@/domain/operations';
import { projectOf } from '../helpers/projects';

describe('format', () => {
  it('escribe el tiempo sin adelantarse', () => {
    expect([0, 44_099, 44_100, 44_100 * 75.99, 44_100 * 3700].map(formatTime)).toEqual(['0:00', '0:00', '0:01', '1:15', '61:40']);
    expect([0, 4409, 4410, 44_100 * 75.99, -5].map(formatTimePrecise)).toEqual(['0:00.0', '0:00.0', '0:00.1', '1:15.9', '0:00.0']);
  });

  it('lee lo que escribe', () => {
    for (const text of ['0:00.0', '0:00.7', '1:15.9', '12:05.3']) expect(formatTimePrecise(parseTime(text)!)).toBe(text);
  });

  it('acepta coma, espacios y segundos solos', () => {
    expect(parseTime(' 1:05,5 ')).toBe(44_100 * 65.5);
    expect(parseTime('90')).toBe(44_100 * 90);
    expect(parseTime('2:00')).toBe(44_100 * 120);
  });

  it('rechaza lo que no es un tiempo', () => {
    for (const text of ['', 'abc', '1:60', '1:5', '1:005', '-1:00', '1:00:00', '1:', ':30', '1:00.']) expect(parseTime(text), text).toBeNull();
  });
});

const past = (history: History) => history.past.map((project) => project.name);

describe('historial', () => {
  const start = projectOf();
  const named = (name: string) => renameProject(start, name);

  it('deshace y rehace', () => {
    const a = named('a');
    const b = named('b');
    let history = push(push(createHistory(start), a), b);
    history = undo(history);
    expect(history.present).toBe(a);
    history = undo(history);
    expect(history.present).toBe(start);
    expect(undo(history)).toBe(history);
    history = redo(redo(history));
    expect(history.present).toBe(b);
    expect(redo(history)).toBe(history);
    expect(past(history)).toEqual(['Prueba', 'a']);
  });

  it('un cambio nuevo descarta lo que se podía rehacer', () => {
    const history = push(undo(push(createHistory(start), named('a'))), named('b'));
    expect(history.future).toEqual([]);
    expect(undo(history).present).toBe(start);
  });

  it('un proyecto igual no suma un paso', () => {
    const history = createHistory(start);
    expect(push(history, start)).toBe(history);
    expect(replacePresent(history, start)).toBe(history);
  });

  it('un arrastre se deshace de una vez', () => {
    let history = push(createHistory(start), named('1'));
    for (const name of ['2', '3', '4']) history = replacePresent(history, named(name));
    expect(history.present.name).toBe('4');
    expect(undo(history).present).toBe(start);
  });

  it('guarda hasta cien pasos', () => {
    let history = createHistory(start);
    for (let i = 0; i < HISTORY_LIMIT + 20; i += 1) history = push(history, named(`p${i}`));
    expect(history.past).toHaveLength(HISTORY_LIMIT);
    expect(history.past[0]!.name).toBe('p19');
  });
});
