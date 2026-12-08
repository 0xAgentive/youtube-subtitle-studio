import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeProxyUrl, redactProxyUrl } from '../src/proxy.ts';

test('normalizes ip:port:user:pass to http URL with credentials', () => {
  const res = normalizeProxyUrl('192.168.1.50:8080:myuser:mypass');
  assert.equal(res, 'http://myuser:mypass@192.168.1.50:8080');
});

test('normalizes ip:port to http://ip:port', () => {
  const res = normalizeProxyUrl('192.168.1.50:8080');
  assert.equal(res, 'http://192.168.1.50:8080');
});

test('normalizes socks5://ip:port:user:pass', () => {
  const res = normalizeProxyUrl('socks5://10.0.0.1:1080:admin:secret');
  assert.equal(res, 'socks5://admin:secret@10.0.0.1:1080');
});

test('preserves valid http and socks5 URLs with auth', () => {
  const res1 = normalizeProxyUrl('http://admin:secret@proxy.example.com:3128');
  assert.equal(res1, 'http://admin:secret@proxy.example.com:3128');

  const res2 = normalizeProxyUrl('socks5://127.0.0.1:1080');
  assert.equal(res2, 'socks5://127.0.0.1:1080');
});

test('redacts password from proxy URL', () => {
  assert.equal(redactProxyUrl('http://myuser:mypass@192.168.1.50:8080'), 'http://myuser:***@192.168.1.50:8080/');
  assert.equal(redactProxyUrl('192.168.1.50:8080:myuser:mypass'), '192.168.1.50:8080:myuser:***');
});
