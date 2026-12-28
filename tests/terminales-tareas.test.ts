import { describe, expect, it } from 'vitest';
import { tareasParaElegir, type TareaBreve } from '../src/client/pages/terminales/useTareas';

const t = (id: string, curso: boolean): TareaBreve => ({ id, title: id, status: 'pendiente', dueDate: null, curso });

describe('selector de tarea de la terminal', () => {
  it('no ofrece las tareas de cursos', () => {
    expect(tareasParaElegir([t('mia', false), t('leccion', true)]).map((x) => x.id)).toEqual(['mia']);
  });
  it('la que ya estaba vinculada se sigue viendo', () => {
    expect(tareasParaElegir([t('leccion', true)], 'leccion').map((x) => x.id)).toEqual(['leccion']);
  });
});
