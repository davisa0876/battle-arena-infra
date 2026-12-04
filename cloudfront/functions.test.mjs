// node --test cloudfront/functions.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const load = (name) => new Function(`${fs.readFileSync(new URL(name, import.meta.url), 'utf8')}; return handler;`)();
const router = load('./76techs-static-router.js');
const edge = load('./76techs-admin-edge.js');
const previous = load('./fixtures/redirect-apex-to-www.js');

const event = (uri, { host = 'www.76techs.com', querystring = {}, headers = {}, cookies = {}, ip = '198.51.100.7' } = {}) => ({
  viewer: { ip },
  request: { method: 'GET', uri, querystring, cookies: { ...cookies }, headers: { host: { value: host }, ...headers } },
});
const route = (uri) => router(event(uri)).uri;

test('the apex redirect is exactly the one in production today', () => {
  for (const [uri, querystring] of [['/', {}], ['/blog/tdd', {}], ['/api/x', { a: { value: '1' }, 'b c': { value: 'd&e' } }], ['/admin/login', {}]]) {
    const input = () => event(uri, { host: '76techs.com', querystring });
    assert.deepEqual(router(input()), previous(input()));
  }
});

test('files are never rewritten', () => {
  for (const uri of ['/index.html', '/robots.txt', '/sitemap.xml', '/ads.txt', '/app-ads.txt', '/favicon.svg', '/assets/index-Ab_1.js', '/blog/tdd/index.html', '/.well-known/assetlinks']) {
    assert.equal(route(uri), uri);
  }
});

test('public clean URLs keep addressing the objects the deploy uploads', () => {
  assert.equal(route('/'), '/index.html');
  for (const uri of ['/about', '/blog', '/blog/tdd', '/privacy', '/privacy-animalkidsquiz', '/administrator']) assert.equal(route(uri), uri);
  assert.equal(route('/about/'), '/about');
  assert.equal(route('/blog/tdd//'), '/blog/tdd');
  assert.equal(route('/About'), '/about');
  assert.equal(route('/blog/tdd/page/2'), '/blog/tdd');
});

test('administration navigation receives the empty shell', () => {
  for (const uri of ['/admin', '/admin/', '/admin/login', '/Admin/Login', '/admin/game-rules/3']) assert.equal(route(uri), '/admin-shell.html');
});

test('every prerendered page of a local portfolio build resolves to a built object', (t) => {
  const dist = new URL('../../76techs-portfolio/dist/', import.meta.url);
  if (!fs.existsSync(new URL('prerender-manifest.json', dist))) return t.skip('no local portfolio build');
  const { pages } = JSON.parse(fs.readFileSync(new URL('prerender-manifest.json', dist), 'utf8'));
  for (const file of pages.map((p) => p.replaceAll('\\', '/'))) {
    const clean = `/${file.replace(/\/?index\.html$/, '')}`;
    const object = route(clean) === '/index.html' ? 'index.html' : `${route(clean).slice(1)}/index.html`;
    assert.ok(fs.existsSync(new URL(object, dist)), `${clean} -> ${object}`);
  }
  for (const required of ['admin-shell.html', 'privacy-animalkidsquiz/index.html']) assert.ok(fs.existsSync(new URL(required, dist)), required);
});

test('the admin edge replaces any client-supplied address, secret and bearer token', () => {
  const out = edge(event('/api/admin/login', {
    headers: {
      'x-admin-viewer-ip': { value: '203.0.113.9', multiValue: [{ value: '203.0.113.9' }, { value: '203.0.113.10' }] },
      'x-origin-verify': { value: 'guess' },
      authorization: { value: 'Bearer player' },
      'x-csrf-token': { value: 't' },
      'content-type': { value: 'application/json' },
    },
    ip: '2001:db8::7',
  }));
  assert.deepEqual(out.headers['x-admin-viewer-ip'], { value: '2001:db8::7' });
  assert.equal(out.headers['x-origin-verify'], undefined);
  assert.equal(out.headers.authorization, undefined);
  assert.equal(out.headers['x-csrf-token'].value, 't');
  assert.equal(out.headers['content-type'].value, 'application/json');
  assert.equal(out.uri, '/api/admin/login');
});

test('only the administrator session cookie leaves the edge', () => {
  const cookies = { ba_admin_session: { value: 'a' }, 'XSRF-TOKEN': { value: 'x' }, battle_arena_session: { value: 'p' }, _ga: { value: 'g' } };
  assert.deepEqual(edge(event('/api/admin/me', { cookies })).cookies, { ba_admin_session: { value: 'a' } });
  assert.deepEqual(edge(event('/api/admin/me', { cookies: { _ga: { value: 'g' } } })).cookies, {});
});

test('the admin API on the apex is redirected without changing the method', () => {
  const out = edge(event('/api/admin/login', { host: '76techs.com' }));
  assert.equal(out.statusCode, 308);
  assert.equal(out.headers.location.value, 'https://www.76techs.com/api/admin/login');
});
