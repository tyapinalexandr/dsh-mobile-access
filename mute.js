/*
 * The mute record behind answer and prompt notifications.
 *
 * A chat or a whole workspace can be muted from its own menu. The Host consults
 * this list before it pushes, and the page consults it before it draws a banner,
 * so a muted chat keeps both silent at once: muting only the page would leave the
 * phone buzzing, and muting only the Host would leave the window drawing the
 * banner it was told to stop.
 *
 * This module is only the record — decoding, one mutation, and the membership
 * question. Storage, routes and the page live elsewhere, which is also why it has
 * no imports: every function here is checkable without a Host.
 *
 * A record this plugin did not write reads as "nothing is muted" rather than as
 * a failure. The list is a courtesy; a phone that hears nothing because a record
 * got into an unknown shape would be worse than one banner it did not need.
 */

/**
 * How many muted ids one kind holds.
 *
 * A ceiling rather than a policy: a page that muted in a loop would otherwise
 * grow the record without bound, and the answer is one row of JSON. The oldest
 * id is dropped when a new one arrives at the limit.
 */
export const MUTE_LIMIT = 200

/**
 * The two kinds of mute, as the record and the routes spell them.
 *
 * A chat and its workspace are separate ids with separate lists: unmuting a
 * workspace must bring back exactly the chats that the workspace silenced, and
 * must not remove a chat the operator muted on its own.
 */
export const MUTE_KINDS = ['session', 'workspace']

/**
 * Clean one stored list.
 *
 * Only strings with content survive: a number, an empty string or a nested
 * object is not an id this plugin wrote, and keeping it would make the list
 * compare false against the ids the page and the Session list carry.
 *
 * @param value - whatever the payload held under `sessions` or `workspaces`.
 * @returns a fresh list of unique ids, at most {@link MUTE_LIMIT} long.
 */
function idList (value) {
  if (!Array.isArray(value)) return []
  const seen = new Set()
  for (const entry of value) {
    if (typeof entry !== 'string' || entry === '') continue
    seen.add(entry)
    if (seen.size >= MUTE_LIMIT) break
  }
  return [...seen]
}

/**
 * Decode one stored mute record.
 *
 * A payload this plugin did not write — or one from a future version — is not
 * repaired here: the caller decides whether that is an error or an empty state,
 * exactly as the push record does.
 *
 * @param record - whatever the credential store returned.
 * @returns `{ sessions, workspaces }`, or undefined when the shape is foreign.
 */
export function readMuteRecord (record) {
  if (record === undefined) return undefined
  if (record.kind !== 'grant') return undefined
  const payload = record.payload
  if (payload === null || typeof payload !== 'object') return undefined
  return {
    sessions: idList(payload.sessions),
    workspaces: idList(payload.workspaces),
  }
}

/**
 * The record a write stores.
 *
 * Both lists are always written whole, even when this write changed one of them:
 * a later read must not mistake a list the save did not mention for "nothing is
 * muted", which is how a patch-shaped payload loses the other kind.
 *
 * @param mute - the lists to store.
 * @returns a grant record for the credential store.
 */
export function muteRecord (mute) {
  return {
    kind: 'grant',
    payload: {
      version: 1,
      sessions: idList(mute?.sessions),
      workspaces: idList(mute?.workspaces),
    },
  }
}

/**
 * One chat or workspace muted or unmuted.
 *
 * Muting twice is not an error and unmuting something that was not muted is not
 * one either: the two menus can be pressed faster than the answer comes back, and
 * the record only has to end up in the state the last press asked for. The other
 * list is untouched.
 *
 * @param mute - the lists before this change; undefined means nothing is muted.
 * @param kind - `session` or `workspace`.
 * @param id - the chat or workspace id.
 * @param muted - whether it should be muted.
 * @returns the two lists after the change.
 */
export function toggledMute (mute, kind, id, muted) {
  const key = kind === 'workspace' ? 'workspaces' : 'sessions'
  const current = idList(mute?.[key])
  const next = current.filter((entry) => entry !== id)
  if (muted) {
    next.push(id)
    // The oldest entry goes, not the newest: the press that just happened is the
    // one the operator is looking at, and a full list is otherwise a bit of UI
    // where a mute silently does nothing.
    if (next.length > MUTE_LIMIT) next.splice(0, next.length - MUTE_LIMIT)
  }
  return kind === 'workspace'
    ? { sessions: idList(mute?.sessions), workspaces: next }
    : { sessions: next, workspaces: idList(mute?.workspaces) }
}

/**
 * Whether a chat's notifications are muted.
 *
 * A chat is muted either by its own id or by any workspace that accounts for it.
 * The caller passes the workspace ids it found for the chat, because this module
 * knows nothing about the Workspace registry — and because the same answer has to
 * be available on the page, which reads its own workspace snapshot.
 *
 * @param mute - the lists in effect; undefined means nothing is muted.
 * @param sessionId - the chat that is about to announce something.
 * @param workspaceIds - workspaces that account for that chat, or an empty list.
 * @returns whether a notification from this chat must stay silent.
 */
export function isMuted (mute, sessionId, workspaceIds = []) {
  if (mute === undefined || mute === null) return false
  if (!Array.isArray(mute.sessions) || !Array.isArray(mute.workspaces)) return false
  if (mute.sessions.includes(sessionId)) return true
  if (mute.workspaces.length === 0) return false
  return workspaceIds.some((id) => mute.workspaces.includes(id))
}

/**
 * The change one notification-settings request asks for.
 *
 * Validation lives here so the route and its tests share one reading of the body:
 * a request this returns undefined for must not be written even partially.
 *
 * @param body - parsed JSON body of the request.
 * @returns `{ kind, id, muted }`, or undefined when the request is not one of ours.
 */
export function readMuteRequest (body) {
  if (body === null || typeof body !== 'object') return undefined
  const action = typeof body.action === 'string' ? body.action : ''
  if (action !== 'mute' && action !== 'unmute') return undefined
  const kind = typeof body.kind === 'string' ? body.kind : ''
  if (!MUTE_KINDS.includes(kind)) return undefined
  const id = typeof body.id === 'string' ? body.id.trim() : ''
  // A sane ceiling rather than a format check: the ids are opaque to this plugin,
  // and a megabyte of them is a broken client, not a chat it forgot to bound.
  if (id === '' || id.length > 256) return undefined
  return { kind, id, muted: action === 'mute' }
}
