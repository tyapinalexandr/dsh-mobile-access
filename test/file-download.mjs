import assert from 'node:assert/strict'
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FILE_ROUTE_PATH, serveOwnedFile } from '../index.js'

const dir = await mkdtemp(join(tmpdir(), 'ma-file-'))
try {
  const file = join(dir, 'sample.bin')
  const payload = Buffer.from('apk-bytes')
  await writeFile(file, payload)
  const url = `http://dsh.internal${FILE_ROUTE_PATH}?path=${encodeURIComponent(file)}`
  const response = await serveOwnedFile(new Request(url))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'application/octet-stream')
  assert.equal(response.headers.get('content-length'), String(payload.length))
  assert.match(response.headers.get('content-disposition') ?? '', /attachment; filename="sample.bin"/)
  assert.equal(Buffer.from(await response.arrayBuffer()).equals(payload), true)

  const head = await serveOwnedFile(new Request(url, { method: 'HEAD' }))
  assert.equal(head.status, 200)
  assert.equal(head.headers.get('content-length'), String(payload.length))
  assert.equal((await head.arrayBuffer()).byteLength, 0)

  const relative = await serveOwnedFile(new Request(`http://dsh.internal${FILE_ROUTE_PATH}?path=${encodeURIComponent('rel/a.txt')}`))
  assert.equal(relative.status, 400)

  const missing = await serveOwnedFile(new Request(`http://dsh.internal${FILE_ROUTE_PATH}?path=${encodeURIComponent(join(dir, 'nope.bin'))}`))
  assert.equal(missing.status, 404)

  const folder = await serveOwnedFile(new Request(`http://dsh.internal${FILE_ROUTE_PATH}?path=${encodeURIComponent(dir)}`))
  assert.equal(folder.status, 403)

  // Larger than the image byte limit the shared api/file route enforces (50 MiB).
  // A sparse file is enough: the handler reports the size and does not refuse it.
  const bigPath = join(dir, 'big.bin')
  const bigSize = 51 * 1024 * 1024
  const handle = await open(bigPath, 'w')
  await handle.truncate(bigSize)
  await handle.close()
  const bigUrl = `http://dsh.internal${FILE_ROUTE_PATH}?path=${encodeURIComponent(bigPath)}`
  const big = await serveOwnedFile(new Request(bigUrl))
  assert.equal(big.status, 200)
  assert.equal(Number(big.headers.get('content-length')), bigSize)
  await big.body.cancel()
} finally {
  await rm(dir, { recursive: true, force: true })
}

console.log('file download ok')
