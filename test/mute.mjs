// Drives `mute.js` on its own: no Host, no credential store, no page.
//
// The record is the one fact both halves read — the Host before it pushes, the
// page before it draws a banner — so a decode that quietly keeps a value nobody
// wrote would silence a chat on one side and not the other.
//
//   node test/mute.mjs

import assert from 'node:assert/strict'
import {
  MUTE_LIMIT,
  isMuted,
  muteRecord,
  readMuteRecord,
  readMuteRequest,
  toggledMute,
} from '../mute.js'

// An absent record and a foreign one differ: the first means "nothing is muted"
// and the second means "this plugin cannot read this record", and the Host is the
// one that decides which of those is reported to the page.
assert.equal(readMuteRecord(undefined), undefined)
assert.equal(readMuteRecord({ kind: 'other', payload: {} }), undefined)
assert.equal(readMuteRecord({ kind: 'grant' }), undefined)
assert.equal(readMuteRecord({ kind: 'grant', payload: null }), undefined)
assert.equal(readMuteRecord({ kind: 'grant', payload: 'text' }), undefined)
assert.deepEqual(readMuteRecord({ kind: 'grant', payload: {} }), { sessions: [], workspaces: [] })

// Only an id this plugin could have written survives decoding. Anything else —
// a number, an empty string, a nested object — would compare false against the
// ids the Session list and the Workspace registry carry.
assert.deepEqual(
  readMuteRecord({ kind: 'grant', payload: { sessions: ['a', 'a', '', 7, null, 'b'], workspaces: ['w'] } }),
  { sessions: ['a', 'b'], workspaces: ['w'] },
)
assert.deepEqual(
  readMuteRecord({ kind: 'grant', payload: { sessions: 'a', workspaces: { id: 'w' } } }),
  { sessions: [], workspaces: [] },
)

// A record written by this plugin decodes back to what was stored. This is the
// round trip the credential store performs on every write, so a shape that does
// not survive it would lose the list on the next save.
const stored = { sessions: ['s1'], workspaces: ['w1'] }
assert.deepEqual(readMuteRecord(muteRecord(stored)), stored)
assert.equal(muteRecord(stored).payload.version, 1)
assert.deepEqual(muteRecord(undefined), { kind: 'grant', payload: { version: 1, sessions: [], workspaces: [] } })

// One press changes one list. The workspace list must survive a chat mute and the
// other way round, or muting a chat would silently unmute every workspace.
{
  const afterChat = toggledMute({ sessions: [], workspaces: ['w1'] }, 'session', 's1', true)
  assert.deepEqual(afterChat, { sessions: ['s1'], workspaces: ['w1'] })
  const afterWorkspace = toggledMute(afterChat, 'workspace', 'w2', true)
  assert.deepEqual(afterWorkspace, { sessions: ['s1'], workspaces: ['w1', 'w2'] })
  const unmutedChat = toggledMute(afterWorkspace, 'session', 's1', false)
  assert.deepEqual(unmutedChat, { sessions: [], workspaces: ['w1', 'w2'] })
}

// Pressing twice is not an error, and unmuting something never muted is not one
// either: the menu can be pressed faster than the answer comes back.
assert.deepEqual(toggledMute({ sessions: ['s1'], workspaces: [] }, 'session', 's1', true), { sessions: ['s1'], workspaces: [] })
assert.deepEqual(toggledMute({ sessions: [], workspaces: [] }, 'session', 's1', false), { sessions: [], workspaces: [] })
assert.deepEqual(toggledMute(undefined, 'workspace', 'w1', true), { sessions: [], workspaces: ['w1'] })

// A full list keeps the press that just happened and drops the oldest id: a mute
// that is accepted and then silently discarded is the worse bug of the two.
{
  const full = { sessions: Array.from({ length: MUTE_LIMIT }, (_, index) => `s${String(index)}`), workspaces: [] }
  const next = toggledMute(full, 'session', 'new', true)
  assert.equal(next.sessions.length, MUTE_LIMIT)
  assert.equal(next.sessions.at(-1), 'new', 'the newest mute stays')
  assert.equal(next.sessions.includes('s0'), false, 'the oldest mute is the one dropped')

  // Re-muting an id already in a full list is not an eviction.
  const again = toggledMute(full, 'session', 's5', true)
  assert.equal(again.sessions.length, MUTE_LIMIT)
  assert.equal(again.sessions.includes('s5'), true)
}

// The membership question: a chat is muted by its own id or by any workspace that
// accounts for it. A workspace the chat does not belong to leaves it audible.
const mute = { sessions: ['chat-1'], workspaces: ['ws-1'] }
assert.equal(isMuted(mute, 'chat-1', []), true, 'a chat muted on its own')
assert.equal(isMuted(mute, 'chat-2', ['ws-1']), true, 'a chat of a muted workspace')
assert.equal(isMuted(mute, 'chat-2', ['ws-2']), false, 'another workspace does not silence it')
assert.equal(isMuted(mute, 'chat-2', ['ws-2', 'ws-1']), true, 'one of its workspaces is enough')
assert.equal(isMuted(mute, 'chat-2', []), false, 'no workspace known means only its own mute counts')
assert.equal(isMuted(undefined, 'chat-1', ['ws-1']), false, 'nothing muted means nothing is silenced')
assert.equal(isMuted({ sessions: [], workspaces: [] }, 'chat-1', ['ws-1']), false)
// A shape that is not this plugin's lists reads as "audible", never as muted.
assert.equal(isMuted({ sessions: 'x', workspaces: 'y' }, 'x', ['y']), false)

// The request body validation is shared with the route: a body it refuses must
// not be written even partially, so the two actions and the two kinds are exact.
assert.deepEqual(readMuteRequest({ action: 'mute', kind: 'session', id: 's1' }), { kind: 'session', id: 's1', muted: true })
assert.deepEqual(readMuteRequest({ action: 'unmute', kind: 'workspace', id: ' w1 ' }), { kind: 'workspace', id: 'w1', muted: false })
for (const body of [
  undefined,
  null,
  'text',
  {},
  { action: 'read', kind: 'session', id: 's1' },
  { action: 'mute', kind: 'chat', id: 's1' },
  { action: 'mute', kind: 'session', id: '' },
  { action: 'mute', kind: 'session', id: '   ' },
  { action: 'mute', kind: 'session' },
  { action: 'mute', kind: 'session', id: 7 },
  { action: 'mute', kind: 'session', id: 'x'.repeat(257) },
]) {
  assert.equal(readMuteRequest(body), undefined, `not a mutation this plugin accepts: ${JSON.stringify(body)}`)
}

console.log(`mute: ${String(MUTE_LIMIT)} ids per kind, decode and membership — OK`)
