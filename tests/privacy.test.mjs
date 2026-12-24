import assert from 'node:assert/strict';
import test from 'node:test';
import { reportUrl, reportPath, reportError } from '../dist/esm/core/privacy.js';

test('shareable URLs omit secrets without disclosing private route values', () => {
  const address = 'https://name:pass@demo.invalid/users/fixture42?ref=hidden#private';
  assert.equal(reportUrl(address), 'https://demo.invalid/users/[redacted]');
  assert.equal(reportPath('/some/user%40example.invalid?token=hidden'), '/some/[redacted]');
  assert.equal(reportPath('/shop/cart'), '/shop/cart');
  assert.doesNotMatch(reportError(new Error('Failure ' + address)), /fixture42|hidden|private|pass/);
});

test('legacy report copies protect selectors and HTML but retain structural positions', async () => {
  const { shareable } = await import('../dist/esm/core/privacy.js');
  const data = { target: ['#fixture42', ':root > :nth-child(2)'], route: '/users/fixture42?fixture42', htmlSnippet: 'fixture42', failureSummary: 'fixture42' };
  const copy = shareable(data);
  assert.doesNotMatch(JSON.stringify(copy), /fixture42/);
  assert.equal(copy.target[1], data.target[1]);
  assert.equal(data.target[0], '#fixture42');
});
