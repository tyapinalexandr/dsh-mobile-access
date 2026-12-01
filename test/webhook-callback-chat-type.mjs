// Classifies callback `chatType` from the hosting message chat (`webhook.js:166`).
import assert from 'node:assert/strict'
import { readUpdate } from '../webhook.js'

const callbackFromChat = (type, chatId = type === 'private' ? 42 : -100500) => ({
  update_id: 1,
  callback_query: {
    id: 'cb-1',
    data: 'probe',
    from: { id: 42, language_code: 'ru' },
    message: { message_id: 9, chat: { id: chatId, type } },
  },
})

const privateUpdate = readUpdate(callbackFromChat('private'))
assert.equal(privateUpdate.kind, 'callback')
assert.equal(privateUpdate.chatType, 'private', 'private callbacks carry private chatType')

const groupUpdate = readUpdate(callbackFromChat('group'))
assert.equal(groupUpdate.chatType, 'group', 'group callbacks carry group chatType')

const supergroupUpdate = readUpdate(callbackFromChat('supergroup', -100501))
assert.equal(supergroupUpdate.chatType, 'supergroup')

// A callback whose message has no chat type must not pretend to be private.
const bare = readUpdate({
  update_id: 2,
  callback_query: {
    id: 'cb-2',
    data: 'x',
    from: { id: 42 },
    message: { message_id: 10, chat: { id: 42 } },
  },
})
assert.equal(bare.chatType, '', 'missing chat.type is not treated as private')

console.log('webhook: callback chatType classification — OK')