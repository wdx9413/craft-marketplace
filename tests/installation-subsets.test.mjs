import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

test('each partial installation advertises exactly the selected plugins',()=>{
  const names = JSON.parse(readFileSync('release.json','utf8')).components;
  const doctor = path.resolve('plugins',names[0],'bin/craft-doctor.mjs');
  for (let mask=1; mask<2**names.length; mask++) {
    const selection = names.filter((_,i)=>mask & (1<<i));
    const output = execFileSync(process.execPath,[doctor,'codex',...selection.map(n=>path.resolve('plugins',n))],
      {encoding:'utf8',env:{CRAFT_TRACE:'off'}});
    const {reports,conflicts} = JSON.parse(output);
    assert.deepEqual(reports.map(r=>r.name),selection);
    assert.deepEqual(conflicts,[]);
  }
});
