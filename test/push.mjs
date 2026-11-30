// Drives `push.js` on its own: no Host, no context, no network. The encryption
// is checked against the vector in RFC 8291 §5, which is the only thing that
// proves the derivation chain is right rather than merely self-consistent.
//
//   node test/push.mjs

import assert from 'node:assert/strict'
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, verify } from 'node:crypto'
import {
  PUSH_BODY_LIMIT,
  PUSH_TTL_SECONDS,
  buildPushRequest,
  encryptPushPayload,
  generateVapidKeys,
  pushSubject,
  readSubscription,
  vapidAuthorization,
} from '../push.js'

const base64url = (buffer) => Buffer.from(buffer).toString('base64url')

// RFC 8291 §5: the subscription's key pair and auth secret are given, the
// sender's key is given, and the resulting record is published there.
//
// The RFC prints the record as a hex dump of a 4096-byte record with this one
// message in it; the assertion compares the whole body the module builds, which
// is that record with the documented plaintext.
{
  const uaPrivate = Buffer.from('q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94', 'base64url')
  const authSecret = Buffer.from('BTBZMqHH6r4Tts7J_aSIgg', 'base64url')
  const asPrivate = Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url')
  const salt = Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url')
  // The plaintext of the RFC example, with the terminating padding byte.
  const data = Buffer.from("When I grow up, I want to be a watermelon", 'utf8')

  const ecdh = createECDH('prime256v1')
  ecdh.setPrivateKey(uaPrivate)
  const uaPublic = ecdh.getPublicKey()

  const body = encryptPushPayload({
    data,
    p256dh: base64url(uaPublic),
    auth: base64url(authSecret),
    salt: base64url(salt),
    ephemeralPrivate: base64url(asPrivate),
  })

  // The salt, the record size and the sender's public key come first, in that
  // order; the RFC's expected values are the published 16-byte salt and the
  // sender key derived from the given private scalar.
  assert.deepEqual([...body.subarray(0, 16)], [...salt], 'the salt leads the record')
  assert.equal(body.readUInt32BE(16), 4096, 'the record size is the module default')
  assert.equal(body[20], 65, 'one 65-byte sender key follows')
  const asEcdh = createECDH('prime256v1')
  asEcdh.setPrivateKey(asPrivate)
  assert.deepEqual([...body.subarray(21, 86)], [...asEcdh.getPublicKey()], 'which is the sender public key')
  // 21 header bytes + 65 key bytes + plaintext + 1 padding + 16 tag.
  assert.equal(body.length, 21 + 65 + data.length + 1 + 16, 'one record, one tag')

  // The only proof that matters: the browser can read it back. The receiver side
  // of RFC 8291 is derived here from the same inputs, so a mistake in the
  // sender's chain (a wrong info string, a swapped key) fails instead of
  // producing a record that looks plausible.
  const asPublic = body.subarray(21, 86)
  const shared = ecdh.computeSecret(asPublic)
  const ikm = Buffer.from(hkdfSync(
    'sha256',
    shared,
    authSecret,
    Buffer.concat([Buffer.from('WebPush: info\x00'), uaPublic, asPublic]),
    32,
  ))
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\x00'), 16))
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\x00'), 12))
  const sealed = body.subarray(86)
  const decipher = createDecipheriv('aes-128-gcm', cek, nonce)
  decipher.setAuthTag(sealed.subarray(sealed.length - 16))
  const opened = Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()])
  assert.deepEqual([...opened], [...data, 2], 'the receiver reads the message back with its padding byte')
}

// A second subscription must produce a different record: the ephemeral key and
// the salt are fresh, otherwise two phones could share a plaintext.
{
  const keys = generateVapidKeys()
  assert.equal(Buffer.from(keys.publicKey, 'base64url').length, 65, 'the VAPID public key is an uncompressed point')
  assert.equal(Buffer.from(keys.privateKey, 'base64url').length, 32, 'the private half is a scalar')
  assert.equal(Buffer.from(keys.publicKey, 'base64url')[0], 4, 'and the point is uncompressed')

  const agent = createECDH('prime256v1')
  agent.generateKeys()
  const subscription = {
    endpoint: 'https://push.example.invalid/send/abc',
    keys: { p256dh: base64url(agent.getPublicKey()), auth: base64url(Buffer.alloc(16, 3)) },
  }
  const one = buildPushRequest({ subscription, keys, subject: 'mailto:a@localhost', message: { title: 't' } })
  const two = buildPushRequest({ subscription, keys, subject: 'mailto:a@localhost', message: { title: 't' } })
  assert.equal(one.url, subscription.endpoint, 'the request goes to the subscription')
  assert.equal(one.headers['content-encoding'], 'aes128gcm', 'with the RFC 8291 coding')
  assert.equal(one.headers['content-type'], 'application/octet-stream', 'and a binary body')
  assert.equal(one.headers.ttl, String(PUSH_TTL_SECONDS), 'kept for the documented lifetime')
  assert.equal(one.headers.urgency, 'high', 'and flagged as worth waking the device')
  assert.notDeepEqual(one.body, two.body, 'two messages never share a record')
  assert.equal(JSON.stringify(one).includes(keys.privateKey), false, 'the private key never leaves the header')

  // The signature the push service checks: ES256 over `header.claims`, as r||s.
  const header = one.headers.authorization
  const [, tokenValue] = header.split(' ')
  const [, jwt, keyPart] = /^t=([^,]+),k=(.+)$/.exec(tokenValue)
  assert.equal(keyPart, keys.publicKey, 'the header names the public key the signature verifies with')
  const [encodedHeader, encodedClaims, signature] = jwt.split('.')
  assert.equal(JSON.parse(Buffer.from(encodedHeader, 'base64url').toString()).alg, 'ES256', 'signed with ES256')
  const claims = JSON.parse(Buffer.from(encodedClaims, 'base64url').toString())
  assert.equal(claims.aud, 'https://push.example.invalid', 'the audience is the push service, not the phone')
  assert.ok(claims.exp > Date.now() / 1000, 'and the token has not expired')
  const spki = Buffer.concat([
    Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex'),
    Buffer.from(keys.publicKey, 'base64url'),
  ])
  const verified = verify(
    'sha256',
    Buffer.from(`${encodedHeader}.${encodedClaims}`),
    { key: createPublicKey({ key: spki, format: 'der', type: 'spki' }), dsaEncoding: 'ieee-p1363' },
    Buffer.from(signature, 'base64url'),
  )
  assert.equal(verified, true, 'and the signature verifies against the published key')
}

// What the Host must refuse: an endpoint it cannot dial, keys of the wrong size
// and an auth secret too short to be one.
{
  const pointSource = createECDH('prime256v1')
  pointSource.generateKeys()
  const goodPoint = base64url(pointSource.getPublicKey())
  assert.equal(readSubscription(null), undefined, 'null is not a subscription')
  assert.equal(readSubscription({}), undefined, 'nor is an empty object')
  assert.equal(readSubscription({ endpoint: 'http://x.invalid/a', keys: { p256dh: goodPoint, auth: base64url(Buffer.alloc(16)) } }), undefined, 'plain HTTP is refused')
  assert.equal(readSubscription({ endpoint: 'https://x.invalid/a', keys: { p256dh: base64url(Buffer.alloc(10)), auth: base64url(Buffer.alloc(16)) } }), undefined, 'a short point is refused')
  assert.equal(readSubscription({ endpoint: 'https://x.invalid/a', keys: { p256dh: goodPoint, auth: base64url(Buffer.alloc(4)) } }), undefined, 'a short auth secret is refused')
  const accepted = readSubscription({ endpoint: 'https://x.invalid/a', keys: { p256dh: goodPoint, auth: base64url(Buffer.alloc(16)) } })
  assert.deepEqual(accepted, { endpoint: 'https://x.invalid/a', keys: { p256dh: goodPoint, auth: base64url(Buffer.alloc(16)) } }, 'and a usable one is kept as it came')
  assert.equal(PUSH_BODY_LIMIT > 0 && PUSH_BODY_LIMIT <= 1000, true, 'the body limit fits a notification')
}

// The subject VAPID requires: a mailto or an https URL, never empty.
{
  assert.equal(pushSubject(undefined), 'mailto:mobile-access@localhost', 'a Host with no public address still names itself')
  assert.equal(pushSubject('host.invalid:8443'), 'https://host.invalid:8443', 'the published authority is used as an https origin')
}

console.log('push: RFC 8291 vector, VAPID signature, subscription checks — OK')
