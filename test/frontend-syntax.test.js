import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import vm from 'node:vm';

const FRONTEND_SCRIPTS = ['script.js', 'cart.js', 'auth.js', 'manage-orders.js'];

for (const file of FRONTEND_SCRIPTS) {
  test(`Frontend Syntax - ${file} parses without syntax errors`, () => {
    const code = fs.readFileSync(file, 'utf8');
    assert.doesNotThrow(() => {
      new vm.Script(code, { filename: file });
      execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    }, `${file} must have valid JavaScript syntax`);
  });
}
