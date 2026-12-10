/**
 * Pure decisions behind the public link: who may reach the listener at all, and
 * how a Google sign-in is remembered.
 *
 * Both are kept out of `index.js` because they are worth checking without a
 * running Host: the gate is a header comparison, and the cookie is a signed
 * token with an expiry. Nothing here touches the network or the filesystem.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Normalize a client address for comparison.
 *
 * A proxy may write a port after an IPv4 literal or wrap an IPv6 literal in
 * brackets, and IPv6 hex digits are case-insensitive.
 *
 * @param text - an address as it appears in a forwarded header.
 * @returns the bare address, or undefined when the text is not an address.
 */
export function normalizeAddress (text) {
  if (typeof text !== 'string') return undefined
  let value = text.trim().toLowerCase()
  if (value === '') return undefined
  if (value.startsWith('[')) {
    const close = value.indexOf(']')
    if (close === -1) return undefined
    value = value.slice(1, close)
  }
  const dotted = /^(\d{1,3}(?:\.\d{1,3}){3})(?::\d{1,5})?$/.exec(value)
  if (dotted !== null) {
    const octets = dotted[1].split('.')
    return octets.every((octet) => Number(octet) <= 255) ? dotted[1] : undefined
  }
  const mapped = /^(?:0{0,4}:){0,4}ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(value)
  if (mapped !== null && mapped[1].split('.').every((octet) => Number(octet) <= 255)) return mapped[1]
  return /^[0-9a-f:]+$/.test(value) && value.includes(':') ? value : undefined
}

/**
 * Convert a dotted IPv4 literal to its 32-bit value.
 * @param address - a normalized IPv4 literal.
 * @returns the numeric value, or undefined for anything else.
 */
function ipv4ToInt (address) {
  const parts = address.split('.')
  if (parts.length !== 4) return undefined
  let value = 0
  for (const part of parts) {
    value = value * 256 + Number(part)
  }
  return value
}

/**
 * Compile an allow list written by a human.
 *
 * Entries are separated by commas or whitespace. A single address matches only
 * itself; a `a.b.c.d/len` entry matches the whole IPv4 block. IPv6 is matched
 * literally, because a prefix length on IPv6 is not needed for the case this
 * plugin has: one phone's public address.
 *
 * @param text - configured list, possibly empty.
 * @returns entries for {@link addressAllowed}; unparsable tokens are dropped.
 */
export function parseAllowList (text) {
  const entries = []
  if (typeof text !== 'string') return entries
  for (const token of text.split(/[\s,]+/)) {
    if (token === '') continue
    const slash = token.indexOf('/')
    if (slash === -1) {
      const exact = normalizeAddress(token)
      if (exact !== undefined) entries.push({ exact })
      continue
    }
    const base = normalizeAddress(token.slice(0, slash))
    const bits = Number(token.slice(slash + 1))
    if (base === undefined || !base.includes('.') || !Number.isInteger(bits) || bits < 0 || bits > 32) continue
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0
    entries.push({ network: (ipv4ToInt(base) & mask) >>> 0, mask })
  }
  return entries
}

/**
 * Decide whether a client address is on the allow list.
 * @param entries - compiled list; an empty list admits nobody.
 * @param address - normalized client address.
 * @returns true when the address matches an entry.
 */
export function addressAllowed (entries, address) {
  if (address === undefined) return false
  const value = address.includes('.') ? ipv4ToInt(address) : undefined
  for (const entry of entries) {
    if (entry.exact !== undefined) {
      if (entry.exact === address) return true
      continue
    }
    if (value !== undefined && ((value & entry.mask) >>> 0) === entry.network) return true
  }
  return false
}

/**
 * Read one header a proxy may have repeated.
 *
 * Two shapes reach this function. The `webserver/request` listeners see a
 * `node:http` header bag, where a name maps to one string or to an array of
 * them. A resource handler sees a Fetch `Headers` instead, because Connection
 * hands the entry document a `Request`; a `Headers` exposes nothing by key, so
 * reading it as a bag yields `undefined` for every header and would silently
 * hide the client address and the cookie.
 *
 * @param headers - a `node:http` header bag or a Fetch `Headers`.
 * @param name - header name; case-insensitive for a `Headers`.
 * @returns the single value, the joined values, or undefined when absent.
 */
export function headerValue (headers, name) {
  if (typeof headers?.get === 'function') {
    const value = headers.get(name)
    return typeof value === 'string' ? value : undefined
  }
  const raw = headers?.[name]
  if (typeof raw === 'string') return raw
  if (Array.isArray(raw)) return raw.filter((value) => typeof value === 'string').join(',')
  return undefined
}

/**
 * The client address as the terminating proxy reported it.
 *
 * Tailscale rewrites `x-forwarded-for` with the address it accepted the
 * connection from, so the first hop is the client and cannot be chosen by the
 * client. `x-real-ip` is passed through untouched and is therefore ignored.
 *
 * Absence of the header is meaningful: a loopback or local-network request
 * reaches the listener directly, with no proxy in front, and is not gated here.
 *
 * @param headers - request headers.
 * @returns the normalized client address, or undefined when no proxy wrote one.
 */
export function clientAddress (headers) {
  const forwarded = headerValue(headers, 'x-forwarded-for')
  if (forwarded === undefined) return undefined
  const first = forwarded.split(',')[0]
  return normalizeAddress(first)
}

/**
 * Name of the session cookie for one authority.
 *
 * The authority is part of the name so a cookie minted for the tailnet name is
 * never presented to the local-network address, even though both reach the same
 * listener.
 *
 * @param prefix - plugin-owned cookie prefix.
 * @param authority - bare `host[:port]` the browser used.
 * @returns the cookie name.
 */
export function cookieNameFor (prefix, authority) {
  return prefix + createHash('sha256').update(authority).digest('base64url')
}

/**
 * Parse a `Cookie` header.
 * @param header - verbatim header value.
 * @returns name to value; a repeated name keeps the first, as browsers send most specific first.
 */
export function parseCookies (header) {
  const jar = {}
  if (typeof header !== 'string') return jar
  for (const pair of header.split(';')) {
    const equals = pair.indexOf('=')
    if (equals === -1) continue
    const name = pair.slice(0, equals).trim()
    if (name === '' || name in jar) continue
    const value = pair.slice(equals + 1).trim()
    jar[name] = value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value
  }
  return jar
}

/**
 * Derive a signing key for one purpose.
 *
 * A state token and a session cookie travel through the same browser, so they
 * must not be interchangeable: each is signed with its own key derived from the
 * stored secret, and each payload also names its purpose.
 *
 * @param secret - the stored secret bytes.
 * @param label - purpose name.
 * @returns a 32-byte key.
 */
export function deriveKey (secret, label) {
  return createHmac('sha256', secret).update(label).digest()
}

/**
 * Sign a JSON payload.
 * @param payload - JSON-serializable claims.
 * @param key - derived key.
 * @returns `v1.<payload>.<signature>`, both halves base64url.
 */
export function encodeToken (payload, key) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const signature = createHmac('sha256', key).update(`v1.${body}`).digest('base64url')
  return `v1.${body}.${signature}`
}

/**
 * Verify and decode a signed payload.
 * @param text - token produced by {@link encodeToken}.
 * @param key - derived key.
 * @param now - current time in milliseconds.
 * @returns the claims, or undefined when the token is malformed, forged or expired.
 */
export function decodeToken (text, key, now = Date.now()) {
  if (typeof text !== 'string') return undefined
  const parts = text.split('.')
  if (parts.length !== 3 || parts[0] !== 'v1') return undefined
  const expected = createHmac('sha256', key).update(`v1.${parts[1]}`).digest()
  let given
  try {
    given = Buffer.from(parts[2], 'base64url')
  } catch {
    return undefined
  }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined
  let payload
  try {
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
  } catch {
    return undefined
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return undefined
  if (!Number.isFinite(payload.expiresAt) || payload.expiresAt <= now) return undefined
  return payload
}

/**
 * Render a cookie the way Connection renders its own session cookie.
 *
 * `SameSite=Lax` is required, not optional: the sign-in returns through a
 * top-level GET navigation from `accounts.google.com`, and `Strict` would drop
 * the cookie on that hop. `Secure` is set explicitly because the listener in
 * front of the browser speaks plain HTTP and only the proxy is TLS.
 *
 * @param name - cookie name.
 * @param value - cookie value.
 * @param options.expiresAt - absolute expiry in milliseconds.
 * @param options.maxAgeSeconds - lifetime for the `Max-Age` attribute.
 * @param options.secure - whether to add `Secure`.
 * @param options.path - cookie path; a short-lived sign-in cookie stays under
 *   the routes that read it, instead of riding every request.
 * @returns the `Set-Cookie` value.
 */
export function sessionCookie (name, value, { expiresAt, maxAgeSeconds, secure, path = '/' }) {
  const attributes = [
    `${name}=${value}`,
    `Max-Age=${String(Math.max(0, Math.floor(maxAgeSeconds)))}`,
    `Path=${path}`,
    `Expires=${new Date(expiresAt).toUTCString()}`,
    'HttpOnly',
    'SameSite=Lax',
  ]
  if (secure) attributes.push('Secure')
  return attributes.join('; ')
}

/**
 * Base64url-encode bytes for a stored secret.
 * @param bytes - binary secret.
 * @returns URL-safe text without padding.
 */
export function encodeSecret (bytes) {
  return Buffer.from(bytes).toString('base64url')
}

/**
 * Decode a stored secret.
 * @param text - base64url text.
 * @returns the bytes, or undefined when the text is not valid base64url.
 */
export function decodeSecret (text) {
  if (typeof text !== 'string' || text === '') return undefined
  try {
    const bytes = Buffer.from(text, 'base64url')
    return bytes.length >= 16 ? bytes : undefined
  } catch {
    return undefined
  }
}
