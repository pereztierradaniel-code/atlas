import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/server/config';

beforeEach(() => vi.stubEnv('TERMINALES_RAICES', undefined));
afterEach(() => vi.unstubAllEnvs());

describe('raíces de las terminales', () => {
  it('ofrece los proyectos de Documents\\Codigo y sus áreas, sin dejar de cubrir Documents', () => {
    const docs = join(homedir(), 'Documents');
    const raices = loadConfig().terminalesRaices;
    for (const r of [['Proyectos'], ['Codigo'], ['Codigo', 'Webs'], ['Codigo', 'Automatizaciones'], []]) {
      expect(raices).toContain(resolve(join(docs, ...r)));
    }
  });
});
