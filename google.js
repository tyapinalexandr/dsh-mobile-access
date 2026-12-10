/**
 * Google sign-in for the public link.
 *
 * The Host half owns the two HTTP exchanges; everything here is decided from
 * data alone, so the rules can be read without a network: the PKCE pair, the
 * authorization URL, and whether a returned identity token belongs to the
 * owner.
 *
 * The identity token arrives on the TLS connection to the token endpoint, and
 * Google states that an `id_token` obtained that way needs no signature check.
 * The claim checks below are still required: `aud` proves the token was minted
 * for this client, while `iss` and `exp` catch a response that is not a Google
 * identity token at all.
 */
import { createHash, randomBytes } from 'node:crypto'

/** Where the browser is sent to choose an account. */
export const AUTHORIZATION_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth'

/** Where the authorization code is exchanged for tokens. */
export const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'

/** Both spellings Google uses for its own issuer. */
export const ID_TOKEN_ISSUERS = ['accounts.google.com', 'https://accounts.google.com']

/** The only scope this plugin needs: an address and a display name. */
export const SCOPE = 'openid email profile'

/**
 * Mint a PKCE verifier and its challenge.
 *
 * PKCE is what ties the authorization code to the browser that asked for it:
 * an intercepted code is useless without the verifier, and the verifier never
 * leaves this server in a form a third party can read.
 *
 * @returns a 43-character verifier and the S256 challenge for the URL.
 */
export function createPkce () {
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  return { verifier, challenge }
}

/**
 * Build the URL that starts a Google sign-in.
 *
 * `prompt=select_account` is deliberate: the phone may already hold another
 * Google session, and a silent reuse of it would look like a failed sign-in
 * when the check below rejects that account.
 *
 * @param options.clientId - OAuth client id.
 * @param options.redirectUri - the callback registered for that client.
 * @param options.state - signed value echoed back by Google.
 * @param options.challenge - PKCE challenge.
 * @param options.loginHint - address to preselect, when known.
 * @returns the absolute authorization URL.
 */
export function authorizationUrl ({ clientId, redirectUri, state, challenge, loginHint }) {
  const url = new URL(AUTHORIZATION_ENDPOINT)
  url.searchParams.set('client_id', clientId)
  url.searchParams.set('redirect_uri', redirectUri)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', SCOPE)
  url.searchParams.set('state', state)
  url.searchParams.set('code_challenge', challenge)
  url.searchParams.set('code_challenge_method', 'S256')
  url.searchParams.set('prompt', 'select_account')
  if (typeof loginHint === 'string' && loginHint !== '') url.searchParams.set('login_hint', loginHint)
  return url.href
}

/**
 * Read the claims of an identity token without verifying its signature.
 * @param idToken - the compact JWT Google returned.
 * @returns the claim object, or undefined when the text is not a JWT.
 */
export function decodeIdToken (idToken) {
  if (typeof idToken !== 'string') return undefined
  const parts = idToken.split('.')
  if (parts.length !== 3) return undefined
  let claims
  try {
    claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
  } catch {
    return undefined
  }
  if (claims === null || typeof claims !== 'object' || Array.isArray(claims)) return undefined
  return claims
}

/**
 * Decide whether an identity token belongs to the owner of this workspace.
 *
 * @param claims - decoded claims, or undefined when decoding failed.
 * @param options.clientId - this plugin's OAuth client id.
 * @param options.emails - addresses allowed in, compared case-insensitively.
 * @param options.now - current time in milliseconds.
 * @returns the admitted address, or a reason for the refusal.
 */
export function admittedEmail (claims, { clientId, emails, now = Date.now() }) {
  if (claims === undefined) return { ok: false, reason: 'the identity token could not be read' }
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
  if (!audience.includes(clientId)) return { ok: false, reason: 'the identity token was minted for another client' }
  if (!ID_TOKEN_ISSUERS.includes(claims.iss)) return { ok: false, reason: 'the identity token was not issued by Google' }
  if (!Number.isFinite(claims.exp) || claims.exp * 1000 <= now) return { ok: false, reason: 'the identity token has expired' }
  const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : ''
  if (email === '') return { ok: false, reason: 'the identity token names no address' }
  // An unverified address could be one the account merely typed in, not one it
  // controls, so it may not stand in for the owner.
  if (claims.email_verified !== true && claims.email_verified !== 'true') {
    return { ok: false, reason: `${email} is not a verified Google address` }
  }
  const allowed = emails.filter((value) => typeof value === 'string' && value.trim() !== '')
    .map((value) => value.trim().toLowerCase())
  if (allowed.length === 0) return { ok: false, reason: 'no Google address is configured for this workspace' }
  if (!allowed.includes(email)) return { ok: false, reason: `${email} is not the address this workspace belongs to` }
  return { ok: true, email }
}
