import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import recoveryCases from './assistant-recovery-cases.json' with {type: 'json'};

// Invalid selections must produce a report even without Playwright or a preview.
function rejected(filter: string) {
  const out = mkdtempSync(join(tmpdir(), 'assistant-selection-'));
  try {
    const script = fileURLToPath(new URL('./assistant-ui.browser.mjs', import.meta.url));
    const run = spawnSync(process.execPath, [script], {
      encoding: 'utf8', timeout: 10000,
      env: {
        NODE_ENV: "test",
        ASSISTANT_BROWSER_OUTPUT: out, ASSISTANT_CASES: filter,
        ASSISTANT_WEB_URL: 'http://127.0.0.1:1', ASSISTANT_API_URL: 'http://127.0.0.1:2',
        PLAYWRIGHT_MODULE: 'node:assert',
      },
    });
    assert.equal(run.status, 1, run.stderr);
    const report = JSON.parse(readFileSync(join(out, 'BROWSER_RESULT.json'), 'utf8'));
    assert.equal(report.status, 'FAIL');
    assert.equal(report.complete, false);
    assert.deepEqual(report.cases, []);
    assert.ok(report.errors.length > 0);
    return report;
  } finally {
    rmSync(out, {recursive: true, force: true});
  }
}

test('Assistant selection rejects an empty name or duplicate, including between valid names', () => {
  for (const filter of ['', 'unavailable, ,empty-conversation', 'unavailable,unavailable']) {
    rejected(filter);
  }
});

test('Assistant selection reports zero matches and partial matches before launching a browser', () => {
  assert.deepEqual(rejected('typo').missingCases, ['typo']);
  // Every required recovery case must still exist, including names registered in loops.
  assert.ok(recoveryCases.length > 0);
  assert.equal(new Set(recoveryCases).size, recoveryCases.length);
  const requested = [...recoveryCases, 'typo'];
  const report = rejected(requested.join(','));
  for (const route of ['assistant', 'community']) {
    for (const size of ['desktop', 'mobile']) {
      assert.ok(report.registeredCases.includes(`${route}-dialog-${size}`));
    }
  }
  assert.deepEqual(report.requestedCases, requested);
  assert.deepEqual(report.missingCases, ['typo']);
});
