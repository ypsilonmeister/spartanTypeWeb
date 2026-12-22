import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { HAND_COUNTED, HAND_COUNTED_EXPECTED } from './replayCases';

const script = fileURLToPath(new URL('../../../scripts/replay_metrics.mjs', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'replay-'));
const write = (name: string, value: unknown) => {
  const path = join(dir, name);
  writeFileSync(path, JSON.stringify(value));
  return path;
};
const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('scripts/replay_metrics.mjs', { timeout: 30_000 }, () => {
  it('reports the hand-counted metrics with --json', () => {
    const names = Object.keys(HAND_COUNTED) as (keyof typeof HAND_COUNTED)[];
    const paths = names.map((name) => write(`${name}.json`, HAND_COUNTED[name]));
    const out = execFileSync(process.execPath, [script, 'metrics', ...paths, '--json'], {
      encoding: 'utf8',
    });
    const reports = JSON.parse(out) as unknown[];
    names.forEach((name, i) => expect(reports[i]).toMatchObject(HAND_COUNTED_EXPECTED[name]));
  });

  it('labels a capture once and never overwrites the output', () => {
    const capture = write('capture.json', { ...HAND_COUNTED.keyNotInLayout, labels: null });
    const plan = write('plan.json', [{ code: 'F13', finger: 'LeftRing' }]);
    const out = join(dir, 'labelled.json');
    expect(run('label', capture, plan, out).status).toBe(0);
    const written = readFileSync(out, 'utf8');
    expect(JSON.parse(written).labels).toEqual(['LeftRing']);
    expect(run('label', capture, plan, out).status).toBe(1);
    expect(readFileSync(out, 'utf8')).toBe(written);
  });

  it('exits non-zero on unlabelled or invalid input', () => {
    const unlabelled = write('unlabelled.json', { ...HAND_COUNTED.keyNotInLayout, labels: null });
    const invalid = write('invalid.json', { version: 9 });
    expect(run('metrics', unlabelled)).toMatchObject({ status: 1, stdout: '' });
    expect(run('metrics', invalid).stderr).toMatch(/version/);
    expect(run('metrics').status).toBe(1);
  });
});
