import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Journal } from '../src/journal.js';

test('kill after remote creation, resume native checkpoint without duplicating the effect', t => {
  const dir = mkdtempSync(join(tmpdir(), 'nightproof-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const run = () => spawnSync(process.execPath, ['--import','tsx','test/crash-worker.ts',dir], {encoding:'utf8', timeout:12000});
  const killed = run();
  assert.notEqual(killed.status, 0);
  const db = new Journal(dir);
  try {
    assert.equal(db.get('remote'), 1, killed.stderr);
    assert.equal(db.get<{phase:string}>('checkpoint:hard-kill')?.phase, 'after_superstep');
    assert.throws(() => new Journal(dir), /lock/);
  } finally { db.close(); }
  const resumed = run();
  assert.equal(resumed.status, 0, resumed.stderr);
  const restored = new Journal(dir);
  try {
    assert.equal(restored.get('remote'), 1);
    assert.equal(restored.get<{phase:string}>('checkpoint:hard-kill')?.phase, 'finished');
    assert.deepEqual(restored.events().map(e => e.kind), ['inspect','publish']);
  } finally { restored.close(); }
});
