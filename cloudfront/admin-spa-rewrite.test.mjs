import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const source = fs.readFileSync(new URL('./admin-spa-rewrite.js', import.meta.url), 'utf8');
const handler = new Function(`${source}; return handler;`)();
const rewrite = (uri) => handler({ request: { uri } }).uri;

test('administration navigation receives the shell', () => {
  for (const uri of ['/admin', '/admin/', '/admin/login', '/admin/game-rules/3']) assert.equal(rewrite(uri), '/admin-shell.html');
});

test('assets, public pages and the API are untouched', () => {
  for (const uri of ['/', '/blog/tdd', '/administrator', '/assets/AdminLayout-x.js', '/admin/logo.svg', '/api/admin/me']) assert.equal(rewrite(uri), uri);
});
