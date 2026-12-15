import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
// eslint-disable-next-line test/no-import-node-test -- This project uses the Node.js test runner.
import test from 'node:test'

test('both favicon themes are passive PNG assets with matching dimensions', async () => {
  for (const name of ['favicon.png', 'favicon-dark.png']) {
    const png = await readFile(new URL(`../public/${name}`, import.meta.url))
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
    assert.equal(png.toString('ascii', 12, 16), 'IHDR')
    assert.equal(png.readUInt32BE(16), 64)
    assert.equal(png.readUInt32BE(20), 64)
  }
})

test('the entry page does not load embedded documents or remote scripts', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8')
  assert.doesNotMatch(html, /<\s*(?:iframe|object|embed)\b/i)
  for (const script of html.matchAll(/<script\b[^>]+\bsrc\s*=\s*(['"])(.*?)\1/gi))
    assert.match(script[2], /^\/(?!\/)/)
})
