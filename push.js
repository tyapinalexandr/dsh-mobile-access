/*
 * Web Push, built from `node:crypto` alone.
 *
 * The point of this file is that a phone can be told a turn finished while the
 * page is closed, and nothing in the profile can be installed to do it: the
 * profile is a bundle the user installed, and a push library would be a new
 * dependency for one feature. Both halves of the protocol fit here instead.
 *
 * Two independent pieces are needed, and they are often confused:
 *
 *   - `aes128gcm` encryption (RFC 8291), which hides the message from the push
 *     service. Its key agreement is between the browser's subscription keys and
 *     a keypair minted per message, and has nothing to do with VAPID.
 *   - VAPID (RFC 8292), which proves to the push service which application is
 *     sending. Its keypair is long-lived and is the one that has to be kept.
 *
 * Nothing here touches the network, so both can be checked against the RFC
 * vectors without a Host or a browser.
 */

import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  hkdfSync,
  randomBytes,
  sign,
} from 'node:crypto'

/** Record size the browser is told to expect; one record holds any notification. */
const RECORD_SIZE = 4096

/** How long the push service may keep a message for a phone that is offline. */
export const PUSH_TTL_SECONDS = 12 * 60 * 60

/** How long one VAPID token stays valid; RFC 8292 allows at most 24 hours. */
const VAPID_LIFETIME_SECONDS = 12 * 60 * 60

/**
 * Longest answer preview a notification carries.
 *
 * A phone shows two or three lines and the system clips the rest, so the whole
 * answer would only waste an encrypted record; the words that identify the
 * answer are at the start.
 */
export const PUSH_BODY_LIMIT = 200

/**
 * A fresh application-server keypair.
 *
 * The private half never leaves this machine and never travels to a browser;
 * only {@link VapidKeys.publicKey} does, as `applicationServerKey`.
 *
 * @returns base64url keys, the public one uncompressed (65 bytes).
 */
export function generateVapidKeys () {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  return {
    publicKey: ecdh.getPublicKey().toString('base64url'),
    privateKey: ecdh.getPrivateKey().toString('base64url'),
  }
}

/**
 * The subject a VAPID token names, as a URL the push service can read.
 *
 * RFC 8292 wants a `mailto:` or `https:` address so an operator of the push
 * service can complain about a sender. Nothing here knows an e-mail address, so
 * the Funnel address is used when there is one and a local mailbox otherwise.
 * Google's service accepts both; it uses the value only as contact details.
 *
 * @param authority - the published HTTPS host, when the Host knows one.
 * @returns a `sub` claim.
 */
export function pushSubject (authority) {
  if (typeof authority === 'string' && authority !== '') return `https://${authority}`
  return 'mailto:mobile-access@localhost'
}

/**
 * Check one stored or submitted subscription.
 *
 * A subscription is only useful if the push service will accept a message for
 * it, so the endpoint has to be HTTPS and both keys have to be the right size:
 * a truncated `p256dh` would fail at send time with an error that says nothing
 * about which browser sent it.
 *
 * @param value - a `PushSubscriptionJSON` or anything else.
 * @returns the subscription to store, or undefined when it is not usable.
 */
export function readSubscription (value) {
  if (value === null || typeof value !== 'object') return undefined
  const endpoint = typeof value.endpoint === 'string' ? value.endpoint : ''
  if (!isPushEndpoint(endpoint)) return undefined
  const keys = value.keys
  if (keys === null || typeof keys !== 'object') return undefined
  if (decodeKey(keys.p256dh)?.length !== 65) return undefined
  const auth = decodeKey(keys.auth)
  if (auth === undefined || auth.length < 16) return undefined
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } }
}

/**
 * Whether a string is an endpoint a push service could answer.
 * @param text - candidate endpoint.
 * @returns whether it is an absolute HTTPS URL.
 */
function isPushEndpoint (text) {
  try {
    const url = new URL(text)
    return url.protocol === 'https:' && url.hostname !== ''
  } catch {
    return false
  }
}

/**
 * Decode base64url into bytes.
 * @param text - base64url text.
 * @returns the bytes, or undefined when the text is not base64url.
 */
function decodeKey (text) {
  if (typeof text !== 'string' || text === '') return undefined
  try {
    const bytes = Buffer.from(text, 'base64url')
    return bytes.length > 0 ? bytes : undefined
  } catch {
    return undefined
  }
}

/**
 * Encrypt one message for one subscription (RFC 8291, `aes128gcm`).
 *
 * The layout is the message header followed by a single record:
 * `salt(16) || rs(4, big endian) || idlen(1)=65 || as_public(65) || ct||tag`.
 * The key derivation chains the ECDH secret through the subscription's `auth`
 * secret, so a push service that keeps the body still cannot read it.
 *
 * `salt` and `ephemeralPrivate` exist for the RFC vector test; callers leave
 * them out, and then both are fresh for every message.
 *
 * @param options.data - plaintext to send.
 * @param options.p256dh - subscription public key, base64url.
 * @param options.auth - subscription auth secret, base64url.
 * @param options.salt - 16 bytes, base64url; fresh when omitted.
 * @param options.ephemeralPrivate - sender key, base64url; fresh when omitted.
 * @returns the request body.
 */
export function encryptPushPayload ({ data, p256dh, auth, salt, ephemeralPrivate }) {
  const uaPublic = decodeKey(p256dh)
  if (uaPublic === undefined || uaPublic.length !== 65) throw new Error('the subscription public key is not a P-256 point')
  const authSecret = decodeKey(auth)
  if (authSecret === undefined || authSecret.length < 16) throw new Error('the subscription auth secret is too short')
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  if (ephemeralPrivate !== undefined) {
    const raw = decodeKey(ephemeralPrivate)
    if (raw === undefined || raw.length !== 32) throw new Error('the ephemeral key is not a P-256 private key')
    ecdh.setPrivateKey(raw)
  }
  const asPublic = ecdh.getPublicKey()
  const shared = ecdh.computeSecret(uaPublic)
  // `WebPush: info` binds the two public keys to the secret, so a message cannot
  // be replayed against a different subscription.
  const ikm = Buffer.from(hkdfSync(
    'sha256',
    shared,
    authSecret,
    Buffer.concat([Buffer.from('WebPush: info\x00'), uaPublic, asPublic]),
    32,
  ))
  const nonceSalt = salt === undefined ? randomBytes(16) : decodeKey(salt)
  if (nonceSalt === undefined || nonceSalt.length !== 16) throw new Error('the salt is not 16 bytes')
  const cek = Buffer.from(hkdfSync('sha256', ikm, nonceSalt, Buffer.from('Content-Encoding: aes128gcm\x00'), 16))
  const nonce = Buffer.from(hkdfSync('sha256', ikm, nonceSalt, Buffer.from('Content-Encoding: nonce\x00'), 12))
  // The trailing 0x02 ends the padded plaintext: a record may hold several
  // messages, and the browser has to know where this one stops.
  const plaintext = Buffer.concat([Buffer.isBuffer(data) ? data : Buffer.from(data), Buffer.from([2])])
  const cipher = createCipheriv('aes-128-gcm', cek, nonce)
  const sealed = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()])
  const header = Buffer.alloc(21)
  nonceSalt.copy(header, 0)
  header.writeUInt32BE(RECORD_SIZE, 16)
  header.writeUInt8(65, 20)
  return Buffer.concat([header, asPublic, sealed])
}

/**
 * The `Authorization` header that names this application to the push service.
 *
 * The token's `aud` is the push service's own origin, not the phone's: the
 * service is the one that has to believe the sender. ES256 signs the raw
 * `r||s` pair (`ieee-p1363`), which is what JWT expects and what OpenSSL does
 * not emit by default.
 *
 * @param options.endpoint - the subscription endpoint being addressed.
 * @param options.subject - the `sub` claim, from {@link pushSubject}.
 * @param options.publicKey - VAPID public key, base64url.
 * @param options.privateKey - VAPID private key, base64url.
 * @param options.now - clock, for tests.
 * @returns the header value.
 */
export function vapidAuthorization ({ endpoint, subject, publicKey, privateKey, now = Date.now() }) {
  const audience = new URL(endpoint).origin
  const header = toBase64UrlJson({ typ: 'JWT', alg: 'ES256' })
  const claims = toBase64UrlJson({
    aud: audience,
    exp: Math.floor(now / 1000) + VAPID_LIFETIME_SECONDS,
    sub: subject,
  })
  const signingInput = `${header}.${claims}`
  const signature = sign('sha256', Buffer.from(signingInput), {
    key: privateKeyObject(publicKey, privateKey),
    dsaEncoding: 'ieee-p1363',
  })
  return `vapid t=${signingInput}.${signature.toString('base64url')},k=${publicKey}`
}

/**
 * One JWT part.
 * @param value - claims or header.
 * @returns base64url JSON.
 */
function toBase64UrlJson (value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

/**
 * Turn the stored raw keys into a signing key.
 *
 * `createECDH` can agree on a secret but cannot sign, and JWK import wants the
 * affine coordinates rather than the compressed point, so the public key is
 * split back into `x` and `y` here.
 *
 * @param publicKey - uncompressed point, base64url.
 * @param privateKey - scalar, base64url.
 * @returns a signing key.
 */
function privateKeyObject (publicKey, privateKey) {
  const point = decodeKey(publicKey)
  const scalar = decodeKey(privateKey)
  if (point === undefined || point.length !== 65 || point[0] !== 4) throw new Error('the VAPID public key is not an uncompressed P-256 point')
  if (scalar === undefined || scalar.length !== 32) throw new Error('the VAPID private key is not 32 bytes')
  return createPrivateKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: point.subarray(1, 33).toString('base64url'),
      y: point.subarray(33, 65).toString('base64url'),
      d: scalar.toString('base64url'),
    },
  })
}

/**
 * Everything one push delivery needs, without doing the delivery.
 *
 * @param options.subscription - `{ endpoint, keys: { p256dh, auth } }`.
 * @param options.keys - the stored VAPID keypair.
 * @param options.subject - the `sub` claim.
 * @param options.message - JSON-serializable notification body.
 * @param options.ttl - seconds the push service may keep it; defaults to a day.
 * @param options.now - clock, for tests.
 * @returns the request to send.
 */
export function buildPushRequest ({ subscription, keys, subject, message, ttl = PUSH_TTL_SECONDS, now = Date.now() }) {
  const body = encryptPushPayload({
    data: Buffer.from(JSON.stringify(message), 'utf8'),
    p256dh: subscription?.keys?.p256dh,
    auth: subscription?.keys?.auth,
  })
  return {
    url: subscription.endpoint,
    headers: {
      authorization: vapidAuthorization({
        endpoint: subscription.endpoint,
        subject,
        publicKey: keys.publicKey,
        privateKey: keys.privateKey,
        now,
      }),
      'content-encoding': 'aes128gcm',
      'content-type': 'application/octet-stream',
      // `high` keeps the message out of the queue a dozing phone drains last,
      // which is the whole point of a notification about a finished answer.
      urgency: 'high',
      ttl: String(ttl),
    },
    body,
  }
}
