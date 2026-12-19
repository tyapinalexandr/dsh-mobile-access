// Checks that the Settings card answers the states the Host really reports.
//
// The two halves are written separately: the Host decides where Telegram is
// told to deliver and names the outcome from one set of words, and the card
// decides what to print from another. A card testing for words the Host never
// sends matches no branch at all — a silent empty block, not a visible error —
// so the vocabulary is asserted here rather than left to a screenshot.
//
//   node test/client.mjs

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describeWebhook } from '../webhook.js'

const client = await readFile(new URL('../client.js', import.meta.url), 'utf8')
const host = await readFile(new URL('../index.js', import.meta.url), 'utf8')

/** Every verdict `describeWebhook` can return, one fixture each. */
const verdicts = [
  describeWebhook({ problem: 'no address' }),
  describeWebhook({ info: undefined, wanted: 'https://a.example/hook' }),
  describeWebhook({ info: { url: '', pending: 0 }, wanted: 'https://a.example/hook' }),
  describeWebhook({ info: { url: 'https://other.example/hook', pending: 1 }, wanted: 'https://a.example/hook' }),
  describeWebhook({ info: { url: 'https://a.example/hook', pending: 0 }, wanted: 'https://a.example/hook' }),
].map((view) => view.state)
assert.equal(new Set(verdicts).size, verdicts.length, 'each fixture must reach a different verdict')

// The states the Host records for its own arrangement, read from where it makes
// them; they are set in more than one place, so the source is the list.
const states = [...new Set([...host.matchAll(/webhookView, \{\s*state: '([a-z]+)'/g)].map((m) => m[1]))]
assert.ok(states.length >= 2, 'the Host should record delivery outcomes')

/** The `if`/`else if` chain that draws the delivery line. */
const chain = client.slice(
  client.indexOf('const webhook = telegram?.webhook'),
  client.indexOf('rows.push(h("div", { className: "ma_field", key: "webhook" }'),
)
assert.notEqual(chain, '', 'the card should draw a delivery line')
assert.match(chain, /\}\s*else\s*\{/, 'the delivery chain needs a fallback state')

// The two states worth naming are the two that say something the fallback cannot:
// one means it works, the other means it does not. With them named, the fallback
// is left for "nothing is arranged yet", which is the honest reading of `idle`.
for (const state of ['serving', 'error']) {
  assert.ok(states.includes(state), `the Host should report "${state}"`)
  assert.match(chain, new RegExp(`state === "${state}"`), `the card must single out the state "${state}"`)
}

// A verdict only arrives on Check. Two of them ("could not ask", "no address")
// are answered by the fallback sentence; the rest each name a different problem
// to fix, so they must be named.
const probeChain = client.slice(client.indexOf('if (probe !== null)'), client.indexOf('rows.push(h("div", { className: "ma_field", key: "webhook" }'))
// The catch-all is worded for exactly the case it serves: a verdict that is not a
// plain answer at all, which is what a failed read and a missing address give.
assert.match(probeChain, /telegramWebhookUnknown/, 'the verdict chain needs a fallback for a failed read')
for (const verdict of ['ready', 'none', 'elsewhere']) {
  assert.ok(verdicts.includes(verdict), `Check should be able to return "${verdict}"`)
  assert.match(probeChain, new RegExp(`probed === "${verdict}"`), `the card must name the verdict "${verdict}"`)
}
assert.ok(verdicts.includes('unknown') && verdicts.includes('unavailable'), 'the fallback covers these two')

// And no dead markup in the delivery block: a word it tests for that nothing can
// produce. Other blocks have their own vocabularies, so this stays scoped.
const reachable = new Set([...verdicts, ...states])
for (const [line, word] of chain.matchAll(/(?<![\w.])(?:state|probed) === "([a-z]+)"/g)) {
  assert.ok(reachable.has(word), `the card compares ${line}, which nothing reports`)
}
for (const [line, word] of probeChain.matchAll(/(?<![\w.])(?:state|probed) === "([a-z]+)"/g)) {
  assert.ok(reachable.has(word), `the card compares ${line}, which nothing reports`)
}

// The notification path, which Android Chrome exercises and a desktop browser
// never does. Android refuses `new Notification()` with `Illegal constructor. Use
// ServiceWorkerRegistration.showNotification() instead.`, so the page has to hand
// the words to a service worker — and the Test button has to say so when even
// that is unavailable, instead of the silence the report was about.
{
  const show = client.slice(
    client.indexOf('async function showAnswerNotification'),
    client.indexOf('/**', client.indexOf('async function showAnswerNotification') + 10),
  )
  assert.notEqual(show, '', 'the page should show notifications through one helper')
  // The fallback is the whole fix: without it the phone throws and nothing appears.
  assert.match(show, /registration\.showNotification\(/, 'the page must fall back to the worker registration')
  assert.match(show, /new Notification\(/, 'a browser that allows the constructor still uses it')
  assert.match(show, /data: \{ sessionId/, 'the click has to name the chat, because a chat has no URL')
  // Every reason the helper reports must reach a sentence: a verdict nobody
  // handles is the silent button this started as.
  const verdictsReturned = [...new Set([...show.matchAll(/return "([a-z-]+)"/g)].map((m) => m[1]))]
  assert.ok(verdictsReturned.length >= 3, 'the helper should report why it failed')
  const test = client.slice(client.indexOf('const test = async () => {'), client.indexOf('const rows = [];', client.indexOf('const test = async () => {')))
  for (const verdict of verdictsReturned) {
    // `failed` is the catch-all: the last branch answers it after every named
    // verdict, which is why it needs no comparison of its own.
    if (verdict === 'failed') {
      assert.match(test, /else setNotice\(/, 'the card needs a fallback branch for a refusal it cannot explain further')
      continue
    }
    assert.match(test, new RegExp(`verdict === "${verdict}"`), `the Test button must answer the verdict "${verdict}"`)
  }
  assert.match(test, /notifyTestSent/, 'a test that worked should say so')
  // The worker is registered by the page, not only when Settings is opened, and a
  // click on its notification returns as a message rather than as a callback.
  assert.match(client, /serviceWorker\.register\(SERVICE_WORKER_PATH\)|register\(SERVICE_WORKER_PATH\)/, 'the page must register the worker')
  assert.match(client, /addEventListener\("message"/, 'the page must listen for the click the worker reports')
  assert.match(client, /data\.type !== "open-session"/, 'the message must be the click it sent')
  // The host serves that file, and the gate lets it through: a redirected script
  // is a failed registration, which is how a phone would fall back to silence.
  assert.match(host, /pathname !== SERVICE_WORKER_PATH/, 'the host should answer the worker path')
  assert.match(host, /SERVICE_WORKER_PATH\b[\s\S]{0,400}?no-cache/, 'the worker must not be cached for long')
  assert.match(host, /INSTALL_ASSETS\.has\(url\.pathname\) \|\| url\.pathname === SERVICE_WORKER_PATH/, 'the gate must let the worker through')
  assert.match(host, /notificationclick/, 'the served worker must handle a click')
}

// The notification says which chat it came from and what arrived. The chat name
// is the message title; the body is the opening words of the newest answer, read
// from the turn outline the list snapshot carries. A generic line survives only
// as the fallback, so the helper is exercised rather than matched.
{
  const source = client.slice(
    client.indexOf('function answerPreview('),
    client.indexOf('function AnswerNotifier('),
  )
  assert.notEqual(source, '', 'the notifier should read the answer preview from one helper')
  assert.match(source, /function answerPreview\(list, sessionId\)/, 'the helper takes the list and the chat')
  const answerPreview = new Function(`${source} return answerPreview;`)()
  const withTurns = (...turns) => ({ projectionsBySession: { s: { values: { turnOutline: turns } } } })
  const entry = (turn, response) => ({ turn, seq: turn, prompt: 'вопрос', response })

  assert.equal(answerPreview(withTurns(entry(1, 'Первый ответ')), 's'), 'Первый ответ')
  assert.equal(
    answerPreview(withTurns(entry(1, 'Первый ответ'), entry(2, 'Второй ответ')), 's'),
    'Второй ответ',
    'the newest answer is the one the notification is about',
  )
  assert.equal(answerPreview(withTurns(entry(1, 'Было'), entry(2, '')), 's'), '', 'a turn still running has no answer yet, and the previous one must not stand in for it')
  assert.equal(answerPreview(withTurns(entry(1, '  с полями  ')), 's'), 'с полями')

  // Every shape the projection can take before a chat has answered once.
  for (const list of [undefined, null, {}, { projectionsBySession: {} }, { projectionsBySession: { s: {} } }, withTurns()]) {
    assert.equal(answerPreview(list, 's'), '', `no preview yet: ${JSON.stringify(list)}`)
  }
  assert.equal(answerPreview({ projectionsBySession: { s: { values: { turnOutline: undefined } } } }, 's'), '')

  const notifier = client.slice(
    client.indexOf('function AnswerNotifier('),
    client.indexOf('/** The session list hook only exists', client.indexOf('function AnswerNotifier(')),
  )
  assert.notEqual(notifier, '', 'the overlay should still have its notifier')
  assert.match(notifier, /const preview = answerPreview\(list, row\.id\)/, 'the notifier must read the preview for the chat it announces')
  assert.match(notifier, /body: preview !== "" \? preview : t\("notifyBody"\)/, 'an answer with no text keeps the generic line')
  // The finished flag travels on the session list stream and the preview on the
  // control stream, so the two can be one frame apart; the wait must exist and
  // must end in a notification either way.
  assert.match(notifier, /setTimeout\(/, 'a finished chat may wait a moment for its preview')
  assert.match(notifier, /PREVIEW_GRACE_MS/, 'that wait is bounded')
  assert.match(notifier, /answerPreview\(latest\.current, row\.id\)/, 'the timer must read the freshest list, not the one it was created with')
}


// The decision the notifier makes, exercised rather than matched: the component
// is rendered against a hand-made list snapshot with fake timers, so the race
// between the finished flag and the preview is a fact of the test.
{
  const notifierSource = client.slice(
    client.indexOf('function isSideTurn('),
    client.indexOf('function AnswerNotifierSeat('),
  )
  assert.notEqual(notifierSource, '', 'the overlay should keep its notifier helpers')
  const build = new Function(
    'React', 'notificationsEnabled', 'showAnswerNotification', 'reportHandled', 'document', 'setTimeout', 'clearTimeout',
    `${notifierSource}\nreturn { AnswerNotifier, PREVIEW_GRACE_MS };`,
  )

  const sent = []
  const handled = []
  const showAnswerNotification = (options) => { sent.push(options); return Promise.resolve(showAnswerNotification.verdict ?? null) }
  showAnswerNotification.verdict = null
  const t = (key) => ({ notifyBody: 'Ответ готов', notifyUntitled: 'Чат' })[key]
  const opened = []
  const doc = { visibilityState: 'visible', hasFocus: () => false }
  // The mute list is a prop of the component, exactly as the Host list reaches it;
  // the set is mutable so a mute pressed mid-turn is one render away.
  const mutedChats = new Set()
  let muteRevision = 0

  // One component instance across renders: the refs it keeps are the state
  // under test, so they must survive exactly as React keeps them.
  const refs = []
  const effects = []
  let slot = 0
  const React = {
    useRef: (initial) => {
      if (refs[slot] === undefined) refs[slot] = { current: initial }
      return refs[slot++]
    },
    useEffect: (fn) => { effects.push(fn) },
  }

  const timers = new Map()
  let nextTimer = 1
  const setTimeoutStub = (fn, ms) => { const id = nextTimer++; timers.set(id, { fn, ms }); return id }
  const clearTimeoutStub = (id) => { timers.delete(id) }
  const fireTimers = () => {
    const due = [...timers.values()]
    timers.clear()
    for (const timer of due) timer.fn()
  }

  const { AnswerNotifier, PREVIEW_GRACE_MS } = build(
    React, () => true, showAnswerNotification, (id) => handled.push(id), doc, setTimeoutStub, clearTimeoutStub,
  )
  assert.ok(PREVIEW_GRACE_MS > 0 && PREVIEW_GRACE_MS <= 5000, 'a held notification must still be prompt')

  const chat = (id, fields) => ({
    byId: {
      [id]: { id, running: false, displayTitle: 'План на неделю', retainedBy: { mainView: 0 }, ...fields },
    },
  })
  const outline = (...turns) => ({ values: { turnOutline: turns } })
  const withOutline = (list, sessionId, ...turns) => ({
    ...list,
    projectionsBySession: { [sessionId]: outline(...turns) },
  })
  const render = (list) => {
    effects.length = 0
    slot = 0
    AnswerNotifier({
      useSessions: () => list,
      openSession: (id) => opened.push(id),
      t,
      isMuted: (id) => mutedChats.has(id),
      muteRevision,
    })
    for (const fn of effects) fn()
  }
  // The report follows the banner, not the decision to show one: the page only
  // tells the Host it handled a turn once the banner really appeared.
  const settle = async () => { for (let index = 0; index < 5; index += 1) await Promise.resolve() }

  // A chat that appears already idle is a reload, not an answer.
  render(withOutline(chat('a'), 'a', { turn: 1, seq: 1, prompt: 'вопрос', response: 'Готово' }))
  assert.equal(sent.length, 0, 'a chat that never ran must not announce anything')

  // The turn runs, then finishes with the preview already in the list.
  render(withOutline(chat('a', { running: true }), 'a', { turn: 1, seq: 1, prompt: 'вопрос', response: '' }))
  render(withOutline(chat('a'), 'a', { turn: 1, seq: 1, prompt: 'вопрос', response: 'Тесты зелёные' }))
  assert.equal(sent.length, 1, 'one finished turn is one notification')
  assert.equal(sent[0].title, 'План на неделю', 'the title names the chat')
  assert.equal(sent[0].body, 'Тесты зелёные', 'the body is the start of the answer')
  assert.equal(sent[0].sessionId, 'a', 'the click has to reach the chat it came from')
  await settle()
  assert.deepEqual(handled, ['a'], 'and the host is told the page already showed it')
  assert.equal(timers.size, 0, 'a preview that was already there needs no wait')

  // A banner nobody saw must not silence the phone that could have shown it.
  handled.length = 0
  sent.length = 0
  showAnswerNotification.verdict = 'permission'
  render(withOutline(chat('a2'), 'a2'))
  render(withOutline(chat('a2', { running: true }), 'a2'))
  render(withOutline(chat('a2'), 'a2', { turn: 1, seq: 1, prompt: 'вопрос', response: 'Ответ' }))
  await settle()
  assert.equal(sent.length, 1, 'the page still tries to show it')
  assert.deepEqual(handled, [], 'but a refused banner is not a shown one')
  showAnswerNotification.verdict = null

  // A chat the user is reading stays silent.
  sent.length = 0
  render(withOutline(chat('b', { running: true, retainedBy: { mainView: 1 } }), 'b'))
  doc.hasFocus = () => true
  render(withOutline(chat('b', { retainedBy: { mainView: 1 } }), 'b', { turn: 1, seq: 1, prompt: '', response: 'Ответ' }))
  assert.equal(sent.length, 0, 'the chat in the focused window needs no announcement')
  doc.hasFocus = () => false

  // The finished flag arriving one frame before the preview: held, then sent
  // instead of waiting out the grace period.
  sent.length = 0
  render(withOutline(chat('c'), 'c'))
  render(withOutline(chat('c', { running: true }), 'c'))
  render(withOutline(chat('c'), 'c'))
  assert.equal(sent.length, 0, 'a chat with no preview yet waits')
  assert.equal(timers.size, 1, 'that wait is a bounded timer')
  render(withOutline(chat('c'), 'c', { turn: 1, seq: 1, prompt: 'вопрос', response: 'Позднее превью' }))
  assert.equal(timers.size, 0, 'the held timer is dropped once the preview lands')
  assert.equal(sent.length, 1, 'the held notification still arrives')
  assert.equal(sent[0].body, 'Позднее превью', 'and it carries the answer, not the generic line')

  // No preview ever: the grace period ends in the plain sentence.
  sent.length = 0
  render(withOutline(chat('d'), 'd'))
  render(withOutline(chat('d', { running: true }), 'd'))
  render(withOutline(chat('d'), 'd', { turn: 1, seq: 1, prompt: 'вопрос', response: '' }))
  assert.equal(sent.length, 0, 'still waiting')
  fireTimers()
  assert.equal(sent.length, 1, 'the timer must not swallow the announcement')
  assert.equal(sent[0].body, 'Ответ готов', 'a turn with no text keeps the generic line')

  // The user asked again before the preview landed: the held turn is history.
  sent.length = 0
  render(withOutline(chat('e'), 'e'))
  render(withOutline(chat('e', { running: true }), 'e'))
  render(withOutline(chat('e'), 'e'))
  assert.equal(timers.size, 1, 'the turn is held')
  render(withOutline(chat('e', { running: true }), 'e'))
  assert.equal(timers.size, 0, 'a chat that started answering again drops the held turn')
  fireTimers()
  assert.equal(sent.length, 0, 'announcing a turn the user moved past would name the wrong one')

  // A muted chat is silent here as well as on the phone: the same record gates
  // both halves, so the window must not draw the banner its own Host skipped.
  sent.length = 0
  handled.length = 0
  mutedChats.add('f')
  render(withOutline(chat('f'), 'f'))
  render(withOutline(chat('f', { running: true }), 'f'))
  render(withOutline(chat('f'), 'f', { turn: 1, seq: 1, prompt: 'вопрос', response: 'Тихий ответ' }))
  assert.equal(sent.length, 0, 'a muted chat does not announce its answer')
  assert.equal(timers.size, 0, 'and holds no preview wait either')

  // Muted while the preview is still missing: the held timer is dropped rather
  // than firing a banner for a chat the operator just silenced.
  render(withOutline(chat('g'), 'g'))
  render(withOutline(chat('g', { running: true }), 'g'))
  render(withOutline(chat('g'), 'g'))
  assert.equal(timers.size, 1, 'the turn waits for its preview')
  mutedChats.add('g')
  muteRevision += 1
  render(withOutline(chat('g'), 'g'))
  assert.equal(timers.size, 0, 'a mute pressed during the wait drops the held announcement')
  fireTimers()
  assert.equal(sent.length, 0, 'and the banner never appears')

  // Unmuting is the point of the list: the next finished turn speaks again.
  mutedChats.delete('g')
  muteRevision += 1
  render(withOutline(chat('g'), 'g'))
  render(withOutline(chat('g', { running: true }), 'g'))
  render(withOutline(chat('g'), 'g', { turn: 2, seq: 2, prompt: '', response: 'Снова слышно' }))
  assert.equal(sent.length, 1, 'an unmuted chat announces again')
  assert.equal(sent[0].body, 'Снова слышно')
}

// Background delivery: the subscription this page makes on the phone's behalf.
// The helpers are executed against fake Service Worker and Push APIs, because the
// states that matter — no Push API, permission refused, a Host that says no — are
// exactly the ones a desktop browser never produces.
{
  const source = client.slice(
    client.indexOf('/** Host route that stores and tests this browser\'s push subscription. */'),
    client.indexOf('/**\n\t\t * Tell the Host this page has already announced a finished turn.'),
  )
  assert.notEqual(source, '', 'the page should keep its push helpers together')
  for (const helper of ['pushAvailable', 'decodeApplicationKey', 'subscriptionPayload', 'currentPushSubscription', 'subscribePush', 'unsubscribePush']) {
    assert.match(source, new RegExp(`function ${helper}\\(`), `the card needs ${helper}`)
  }

  /** One build of the helpers with the browser APIs handed in as arguments. */
  const buildPush = ({ worker = true, pushManager = true, registration } = {}) => {
    const quiet = { warn: () => {}, error: () => {} }
    const window = { PushManager: function PushManager () {} }
    // `pushManager` is a getter in every real browser, and reading it off the
    // prototype throws `Illegal invocation`. The fixture is a getter for the same
    // reason: a plain property would make a broken check look correct.
    const prototype = {}
    if (pushManager) {
      Object.defineProperty(prototype, 'pushManager', { get () { throw new TypeError('Illegal invocation') }, configurable: true })
    }
    const ServiceWorkerRegistration = { prototype }
    const requests = []
    const container = {
      ready: Promise.resolve(registration),
      addEventListener: () => {},
      removeEventListener: () => {},
    }
    const api = new Function(
      'window', 'ServiceWorkerRegistration', 'notificationWorker', 'notificationPermission', 'activeRegistration', 'postJson', 'console',
      `${source}\nreturn { pushAvailable, subscribePush, unsubscribePush, currentPushSubscription, decodeApplicationKey, subscriptionPayload };`,
    )(
      window,
      ServiceWorkerRegistration,
      () => (worker === false ? undefined : container),
      () => (buildPush.permission ?? 'granted'),
      async () => registration,
      async (route, body) => {
        requests.push({ route, body })
        return buildPush.answer ?? { ok: true }
      },
      quiet,
    )
    return { ...api, requests, container }
  }
  buildPush.permission = 'granted'
  buildPush.answer = { ok: true }

  const key = Buffer.alloc(65, 7).toString('base64url')
  const subscriptionOf = (endpoint) => ({
    endpoint,
    getKey: (name) => Buffer.alloc(name === 'p256dh' ? 65 : 16, 3),
    unsubscribe: async () => { subscriptionOf.unsubscribed.push(endpoint) },
  })
  subscriptionOf.unsubscribed = []

  // The two conditions are separate: a plain-HTTP page has a worker but no Push
  // API, and only the pair means a notification can arrive with the page closed.
  assert.equal(buildPush({ worker: false }).pushAvailable(), false, 'no worker means no background delivery')
  assert.equal(buildPush({ pushManager: false }).pushAvailable(), false, 'a worker without the Push API is not enough either')
  assert.equal(buildPush().pushAvailable(), true, 'both together are what the card needs')

  // Every refusal names itself, so the card can say which one it was.
  assert.equal(await buildPush({ worker: false }).subscribePush(key), 'unsupported')
  buildPush.permission = 'default'
  assert.equal(await buildPush().subscribePush(key), 'permission', 'without permission nothing is subscribed')
  buildPush.permission = 'granted'
  assert.equal(await buildPush().subscribePush(''), 'no-key', 'a Host with no key cannot be subscribed to')
  assert.equal(await buildPush().subscribePush(undefined), 'no-key')
  assert.equal(await buildPush({ registration: undefined }).subscribePush(key), 'no-worker', 'a worker that never became ready is named')

  // A refused host answer and a thrown subscribe are both failures, not silence.
  buildPush.answer = { ok: false, message: 'not usable' }
  const refused = buildPush({ registration: { pushManager: { getSubscription: async () => subscriptionOf('https://p.example.invalid/1') } } })
  assert.equal(await refused.subscribePush(key), 'failed', 'a host that refuses the subscription is reported')
  buildPush.answer = { ok: true }
  const throwing = buildPush({ registration: { pushManager: { getSubscription: async () => null, subscribe: async () => { throw new Error('AbortError') } } } })
  assert.equal(await throwing.subscribePush(key), 'failed', 'a browser that refuses to subscribe is reported')

  // The success path: the subscription is sent as endpoint plus two base64url keys.
  const fresh = buildPush({ registration: { pushManager: { getSubscription: async () => null, subscribe: async () => subscriptionOf('https://p.example.invalid/2') } } })
  assert.equal(await fresh.subscribePush(key), null, 'the Host accepted the subscription')
  assert.equal(fresh.requests.length, 1, 'one request is sent, not one per attempt')
  assert.equal(fresh.requests[0].route, 'api/mobile-access/push', 'to the push route')
  assert.equal(fresh.requests[0].body.action, 'subscribe', 'as a subscription')
  assert.equal(fresh.requests[0].body.subscription.endpoint, 'https://p.example.invalid/2')
  assert.equal(fresh.requests[0].body.subscription.keys.p256dh.length, 87, 'the point is 65 bytes in base64url')
  assert.equal(fresh.requests[0].body.subscription.keys.auth.length, 22, 'the auth secret is 16 bytes in base64url')

  // An existing subscription is reused: subscribing again would rotate an
  // endpoint the Host already holds, and the phone would stop receiving pushes.
  let subscribeCalls = 0
  const existing = buildPush({ registration: { pushManager: {
    getSubscription: async () => subscriptionOf('https://p.example.invalid/3'),
    subscribe: async () => { subscribeCalls += 1 },
  } } })
  assert.equal(await existing.subscribePush(key), null)
  assert.equal(subscribeCalls, 0, 'a browser that already subscribed is not subscribed twice')
  assert.equal(existing.requests[0].body.subscription.endpoint, 'https://p.example.invalid/3')

  // Unsubscribing names the endpoint to the Host first: the browser drops it on
  // `unsubscribe()`, and the Host needs it to find the row.
  subscriptionOf.unsubscribed.length = 0
  const leaving = buildPush({ registration: { pushManager: { getSubscription: async () => subscriptionOf('https://p.example.invalid/4') } } })
  await leaving.unsubscribePush()
  assert.equal(leaving.requests.length, 1, 'the Host is told about the row')
  assert.equal(leaving.requests[0].body.action, 'unsubscribe')
  assert.equal(leaving.requests[0].body.endpoint, 'https://p.example.invalid/4')
  assert.deepEqual(subscriptionOf.unsubscribed, ['https://p.example.invalid/4'], 'and then the browser forgets it')

  // The card itself: the block appears only where the feature can work, and the
  // buttons match the state the browser reported.
  const card = client.slice(client.indexOf('if (pushAvailable()) {'), client.indexOf('if (isDesktopShell()) {'))
  assert.match(card, /notifyPushTitle/, 'the card must name the block')
  assert.match(card, /notifyPushEnable/, 'and offer the subscription')
  assert.match(card, /notifyPushDisable/, 'with a way back out')
  assert.match(card, /notifyPushTest/, 'and a test that goes through the push service')
  assert.match(card, /subscribed === true/, 'the buttons follow the subscription, not the host count')
  assert.match(client, /notifyPushNeedsHttps/, 'a page that cannot use push says why instead of offering a dead button')
  // Nothing is promised on a plain-HTTP origin: no block, no button.
  const guard = client.slice(client.indexOf('} else if (permission !== "unsupported" && permission !== "denied") {'))
  assert.match(guard.slice(0, 400), /notifyPushNeedsHttps/, 'the HTTPS hint stands in for the block')

  // The browser rotates a subscription on its own, and only a page can mend it:
  // the Host's key lives in the status route. The switch is still honoured.
  const messageSource = client.slice(
    client.indexOf('const onMessage = (event) => {'),
    client.indexOf('container.addEventListener("message", onMessage);'),
  )
  assert.notEqual(messageSource, '', 'the page should handle what the worker posts back')
  const makeOnMessage = (enabled) => {
    const seen = { reads: 0, subscriptions: [], opened: [] }
    const onMessage = new Function(
      'ctx', 'notificationsEnabled', 'readStatus', 'subscribePush', 'openChatSession', 'console',
      `${messageSource}\nreturn onMessage;`,
    )(
      {},
      () => enabled,
      async () => { seen.reads += 1; return { push: { publicKey: 'k' } } },
      async (publicKey) => { seen.subscriptions.push(publicKey) },
      (ctx, id) => seen.opened.push(id),
      console,
    )
    return { onMessage, seen }
  }

  const renewal = makeOnMessage(true)
  renewal.onMessage({ data: { type: 'push-resubscribe' } })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(renewal.seen.reads, 1, 'a rotation reads the key again')
  assert.deepEqual(renewal.seen.subscriptions, ['k'], 'and stores the new endpoint')

  const off = makeOnMessage(false)
  off.onMessage({ data: { type: 'push-resubscribe' } })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(off.seen.reads, 0, 'a phone that turned delivery off is not quietly resubscribed')

  const click = makeOnMessage(true)
  click.onMessage({ data: { type: 'open-session', sessionId: 's-1' } })
  assert.deepEqual(click.seen.opened, ['s-1'], 'a click still opens its chat')
  click.onMessage({ data: { type: 'open-session' } })
  click.onMessage({ data: null })
  assert.deepEqual(click.seen.opened, ['s-1'], 'and nothing else opens anything')

  // The worker itself: it draws the message and announces a rotation.
  assert.match(host, /self\.registration\.showNotification/, 'the served worker draws what the push carried')
  assert.match(host, /pushsubscriptionchange/, 'and reports a rotation the browser made alone')
  assert.match(host, /push-resubscribe/, 'with the message the page listens for')
}

// Resuming after the page was hidden: a phone that stops running the socket's
// keepalive leaves a connection the page still believes in — no close event ever
// arrives, so the backoff never starts. The effect is executed against a fake
// document and a fake connection, because the case that matters (hidden long,
// still "connected") is not reproducible in a desktop browser.
{
  const start = client.indexOf('let hiddenAt = document.visibilityState === "visible"')
  const end = client.indexOf('}, "mobile-access: resume connection");', start)
  assert.ok(start > 0 && end > start, 'the resume effect should still be there')
  const source = `return ctx.effect(() => { ${client.slice(start, end)} }, 'resume');`
  // The threshold comes from the module rather than from a copy here, so the two
  // cannot drift apart.
  const declared = /const WAKE_AFTER_SLEEP_MS = (\d+);/.exec(client)
  assert.ok(declared, 'the page should declare how long hidden counts as a sleep')
  const WAKE_AFTER_SLEEP_MS = Number(declared[1])
  assert.ok(WAKE_AFTER_SLEEP_MS >= 60_000 && WAKE_AFTER_SLEEP_MS <= 600_000, 'and name a real sleep rather than a glance away')

  /** Mount the effect and drive it with a given hidden-time and connection state. */
  const mount = ({ state, hiddenForMs = 0, startedHidden = false }) => {
    const listeners = { visibilitychange: [], pageshow: [] }
    const remove = (name, fn) => {
      const list = listeners[name] ?? []
      const at = list.indexOf(fn)
      if (at >= 0) list.splice(at, 1)
    }
    const document = {
      visibilityState: startedHidden ? 'hidden' : 'visible',
      addEventListener: (name, fn) => listeners[name]?.push(fn),
      removeEventListener: remove,
    }
    let clock = 1_000_000
    const Date = { now: () => clock }
    const calls = { reconnect: 0 }
    const ctx = {
      effect: (fn) => { var cleanup = fn(); return cleanup },
      get: () => ({ state: { getSnapshot: () => state }, reconnect: () => { calls.reconnect += 1 } }),
    }
    const built = new Function('ctx', 'document', 'window', 'Date', 'console', 'WAKE_AFTER_SLEEP_MS', source)
    const window = { addEventListener: (name, fn) => listeners[name]?.push(fn), removeEventListener: remove }
    const run = () => built(ctx, document, window, Date, { warn: () => {} }, WAKE_AFTER_SLEEP_MS)
    return {
      listeners,
      calls,
      /** Let the clock advance, then report the page as shown again. */
      show () {
        clock += hiddenForMs
        document.visibilityState = 'visible'
        for (const fn of listeners.visibilitychange) fn()
      },
      hide () {
        document.visibilityState = 'hidden'
        for (const fn of listeners.visibilitychange) fn()
      },
      run,
    }
  }

  // A healthy, freshly shown page keeps its socket: a reconnecting page would lose
  // whatever the user was typing and reload the state it already shows.
  const fresh = mount({ state: 'connected', hiddenForMs: 2000 })
  fresh.run()
  fresh.hide()
  fresh.show()
  assert.equal(fresh.calls.reconnect, 0, 'a short glance away must not drop a working socket')

  // A phone in a pocket for a minute or two still has a working socket: the Host
  // keeps pinging a hidden page and the browser keeps answering, so switching
  // apps and back must not pay for a full reconnect.
  for (const hiddenForMs of [30_000, 120_000]) {
    const glanced = mount({ state: 'connected', hiddenForMs })
    glanced.run()
    glanced.hide()
    glanced.show()
    assert.equal(glanced.calls.reconnect, 0, `a socket that is still up is kept across ${hiddenForMs / 1000} s away`)
  }

  // Hidden long enough for the Host to have dropped the peer while this side still
  // believes it is connected: that is the half-open socket the report was about.
  const slept = mount({ state: 'connected', hiddenForMs: 10 * 60 * 1000 })
  slept.run()
  slept.hide()
  slept.show()
  assert.equal(slept.calls.reconnect, 1, 'ten minutes asleep means the socket is gone, whatever it claims')

  // Already noticed as broken: the reset must not wait for the backoff.
  const broken = mount({ state: 'disconnected', hiddenForMs: 1000 })
  broken.run()
  broken.hide()
  broken.show()
  assert.equal(broken.calls.reconnect, 1, 'a page that woke up disconnected retries at once')

  const connecting = mount({ state: 'connecting', hiddenForMs: 1000 })
  connecting.run()
  connecting.hide()
  connecting.show()
  assert.equal(connecting.calls.reconnect, 1, 'a retry stuck in flight is reset too')

  // A page restored from the back/forward cache never re-ran its scripts, so its
  // socket is stale by definition, whatever the clock says.
  const restored = mount({ state: 'connected', hiddenForMs: 0 })
  restored.run()
  for (const fn of restored.listeners.pageshow) fn({ persisted: true })
  assert.equal(restored.calls.reconnect, 1, 'a restored page reconnects even if it looks connected')
  for (const fn of restored.listeners.pageshow) fn({ persisted: false })
  assert.equal(restored.calls.reconnect, 1, 'a normal load is not a wake')

  // Unmounting must not leave the listeners behind: a second page load would add
  // another pair and reconnect twice for one wake.
  const again = mount({ state: 'connected', hiddenForMs: 10 * 60 * 1000 })
  const cleanup = again.run()
  assert.equal(typeof cleanup, 'function', 'the effect returns its cleanup')
  cleanup()
  assert.equal(again.listeners.visibilitychange.length, 0, 'and the listeners are gone with it')
  assert.equal(again.listeners.pageshow.length, 0)
}

// Background delivery has to work without a visit to Settings: the phone that
// reported no notifications had never opened that page, so no subscription was
// ever made and the Host had nobody to push to. Three separate facts each broke
// it on its own, and each is asserted here so none can come back.
{
  // The key must be obtainable while nothing is subscribed yet. Reporting it only
  // after a subscription existed made the first subscription impossible.
  assert.match(host, /action !== 'handled' && action !== 'key'/, 'the Host must accept a request for the key')
  const keyBranch = host.slice(host.indexOf("if (action === 'key')"), host.indexOf("if (action === 'subscribe')"))
  assert.notEqual(keyBranch, '', 'and answer it')
  assert.match(keyBranch, /ensurePushState\(credentials\)/, 'minting the pair is what makes a first subscription possible')
  assert.match(keyBranch, /publicKey/, 'and the answer carries the key the page needs')

  // The client asks for it instead of treating a missing key as final.
  assert.match(client, /async function ensurePushKey\(publicKey\)/, 'the page should be able to ask for the key')
  assert.match(client, /action: "key"/, 'through the route the Host serves')
  const subscribe = client.slice(
    client.indexOf('async function subscribePush(publicKey)'),
    client.indexOf('async function unsubscribePush()'),
  )
  assert.notEqual(subscribe, '', 'the subscribe helper should still be one place')
  assert.match(subscribe, /await ensurePushKey\(publicKey\)/, 'and must obtain the key before subscribing')
  // The refusal to subscribe without a key stays legal only after the Host was
  // asked: it used to be the first line, which is what made the first
  // subscription impossible.
  const keyLine = subscribe.indexOf('await ensurePushKey(publicKey)')
  const refusal = subscribe.indexOf('return "no-key"')
  assert.ok(refusal > keyLine, 'a missing key must be refused only after the Host declined to mint one')

  // And no page visit is needed: an effect arms delivery on load and on return.
  const arming = client.slice(
    client.indexOf('async function armPush()'),
    client.indexOf('/**\n\t\t * Subscribe this browser and hand it'),
  )
  assert.notEqual(arming, '', 'the page should arm delivery on its own')
  assert.match(arming, /notificationsEnabled\(\)/, 'a switch turned off must not be overridden')
  assert.match(arming, /notificationPermission\(\) !== "granted"/, 'nor may the page subscribe without the permission')
  assert.match(client, /"mobile-access: arm background delivery"/, 'from an effect rather than a click')

  // The Settings button waited for the key the click itself would mint: the same
  // circle in the other half.
  const card = client.slice(
    client.indexOf('function NotificationCard('),
    client.indexOf('/** Phone glyph for the settings navigation row'),
  )
  assert.notEqual(card, '', 'the Settings card should still own its buttons')
  assert.equal(
    /typeof push\?\.publicKey !== "string"/.test(card),
    false,
    'the subscribe button must not wait for a key that does not exist yet',
  )
}

// The phone drawer is the shell's, but no gesture in the shell opens it — below
// 768 px the sidebar is a modal panel reachable only through a toolbar button,
// which a thumb does not look for. The plugin adds the edge swipe; the shell keeps
// owning the layout, so the gesture must go through the `layout` service rather
// than touching the panel itself, and it must not fire on a scroll.
{
  assert.match(client, /const inject = \["slots", "locale", "connection", "layout", "contextMenus"\]/, 'the gesture needs the shell layout service declared, and the menus need theirs')
  const swipe = client.slice(
    client.indexOf('const DRAWER_EDGE_PX'),
    client.indexOf('/**\n\t\t * True inside the Desktop window'),
  )
  const pureStart = client.indexOf('/* gestures:pure */')
  const pureEnd = client.indexOf('/* gestures:pure-end */')
  const gesture = client.slice(pureStart, pureEnd)
  assert.notEqual(swipe, '', 'the swipe should be one readable helper')
  assert.match(swipe, /function installDrawerSwipe\(ctx\)/, 'the listener setup is a helper of its own')
  assert.match(swipe, /installPanelEdgeSwipe/, 'and it delegates to the edge installer')
  assert.match(gesture, /toggleSidebar\(ctx\)/, 'by asking the shell to toggle through layout')
  assert.match(gesture, /data-sidebar-drawer/, 'while reading the drawer state the shell itself publishes')
  assert.match(gesture, /data-sidebar-collapsed/, 'rather than one of its own')
  // The two guards that keep an ordinary scroll and a mid-screen tap harmless.
  assert.match(gesture, /TOUCH_MIN_RUN_PX/, 'a flick shorter than a real swipe must not count')
  assert.match(gesture, /TOUCH_DIRECTION_RATIO/, 'and neither must a mostly vertical drag')
  assert.match(gesture, /touchcancel/, 'a gesture the browser cancels must be dropped')
  assert.equal(
    (gesture.match(/\.addEventListener\(/g) ?? []).length,
    (gesture.match(/removeEventListener/g) ?? []).length + (gesture.match(/watcher\.destroy\(\)/g) ?? []).length,
    'every gesture listener is removed again',
  )
  assert.match(gesture, /function listen\(target, type, fn, options\) \{[\s\S]*removeEventListener/, 'each listen() pairs add with remove')
  assert.match(gesture, /return \(\) => \{\s*for \(const stop of stops\) stop\(\)/, 'touch installers unwind via stops')
  const navGestures = client.slice(
    client.indexOf('function installNavigationGestures'),
    client.indexOf('/* gestures:pure-end */'),
  )
  assert.match(navGestures, /stop\(\) \{[\s\S]*for \(const stop of stops\) stop\(\)/, 'navigation gestures stop unwinds every installer')
  const backInApp = client.slice(
    client.indexOf('function installBackInApp'),
    client.indexOf('function installNavigationGestures'),
  )
  assert.match(backInApp, /CloseWatcher/, 'an open drawer takes the system Back')
  assert.match(backInApp, /toggleSidebar\(ctx\)/, 'that Back closes the chat list')
  assert.equal(/startSession/.test(backInApp), false, 'back does not create a chat')
  assert.match(backInApp, /history\?\.back\?\.\(\)/, 'back from the new chat leaves the app')
  assert.match(backInApp, /function installToastSwipe/, 'a top toast can be swiped away')
  assert.match(backInApp, /for \(const stop of stops\) stop\(\)/, 'back-in-app teardown unwinds every listener')
  assert.match(client, /"mobile-access: drawer swipe"/, 'and the effect is mounted')
}

// A file the chat names opens on a phone in the fullscreen right sidebar, and
// the header of that preview holds nothing to save it with: its only occupant is
// the desktop "open in" control, which draws nothing away from the desktop.
{
  assert.ok(client.includes('ctx.slots.inject("sidebar.right.tab.document.actions"'), 'the download cell needs the document header')
  assert.ok(client.includes('id: "mobile-access.download"'), 'and an id of its own, so the shipped cell is not replaced')

  const start = client.indexOf('function downloadHref(')
  const end = client.indexOf('/**', start)
  assert.ok(start > 0 && end > start, 'the href helper should be readable on its own')
  const hrefAt = (base) => new Function('document', `${client.slice(start, end)}; return downloadHref`)({ baseURI: base })
  const href = hrefAt('https://example.ts.net:8443/')
  assert.equal(href('/w/report.pdf'), 'https://example.ts.net:8443/api/mobile-access/file?path=%2Fw%2Freport.pdf')
  assert.equal(href('/w/two words & one.txt'), 'https://example.ts.net:8443/api/mobile-access/file?path=%2Fw%2Ftwo%20words%20%26%20one.txt')
  // The cases the file route itself refuses: no absolute path has a meaning
  // there, a network prefix has no route, and a control character is not a name.
  for (const refused of ['', 'w/rel.txt', '//server/share.txt', '/w/a' + String.fromCharCode(10) + 'b', undefined, null, 7]) {
    assert.equal(href(refused), undefined, `not a path the file route serves: ${String(refused)}`)
  }
  // The Desktop window is the other base that answers, and no other scheme is.
  assert.equal(hrefAt('dsh-app://app/index.html')('/w/a.txt'), 'dsh-app://app/api/mobile-access/file?path=%2Fw%2Fa.txt')
  assert.equal(hrefAt('file:///tmp/index.html')('/w/a.txt'), undefined)

  const action = client.slice(client.indexOf('function DocumentDownloadAction('), client.indexOf('/** The session list hook only exists'))
  assert.ok(action.length > 0, 'the cell should be one component')
  assert.ok(action.includes('if (href === undefined) return null'), 'and draw nothing when the page cannot offer a link')
  assert.ok(action.includes('h("a", {'), 'a download is the browser job, not one the page fetches')
  assert.ok(action.includes('download: name'), 'the saved file keeps the name it has on disk')
  assert.ok(action.includes('ma_download'), 'styled as a tap target rather than a hover control')
  assert.ok(action.includes('"aria-label"'), 'and named for a screen reader')

  for (const table of [client.slice(client.indexOf('const en = {'), client.indexOf('const ru = {')), client.slice(client.indexOf('const ru = {'))]) {
    assert.equal((table.match(/fileDownload:/g) ?? []).length, 1, 'each dictionary names the action once')
  }
  assert.ok(client.includes('.ma_download_label{display:none}'), 'a narrow header keeps the glyph and drops the word')
  assert.ok(client.includes('min-width:32px;min-height:32px'), 'and the target stays thumb-sized')
}

// Mirroring is a row in the bot card, not a third form: the Host stores it as
// its own grant, so the card must read it back from status, place it after the
// delivery block (it needs a bot to mean anything), and post only that flag.
//
// It is drawn the way the answer-notification rows are — a dot with the state
// said in words, then one button naming the next action — so a phone reads both
// states without having to know what a switch position means from memory.
{
  const card = client.slice(
    client.indexOf('function TelegramCard('),
    client.indexOf('/** The Settings page itself. */'),
  )
  assert.notEqual(card, '', 'the bot card should still be one component')

  const webhookRow = card.indexOf('rows.push(h("div", { className: "ma_field", key: "webhook" }')
  const echoRow = card.indexOf('rows.push(h("div", { className: "ma_field", key: "echo" }')
  assert.ok(webhookRow > 0, 'the delivery row should still be drawn')
  assert.ok(echoRow > webhookRow, 'the mirror belongs after delivery, not beside the token')

  assert.match(card, /const storedEcho = telegram\?\.echo === true/, 'the row reads the stored grant')
  assert.match(card, /postJson\(TELEGRAM_ROUTE, \{ action: "echo", echo: wanted \}\)/, 'one request flips exactly one flag')

  const echoBlock = card.slice(
    card.indexOf('// The mirror is last because'),
    card.indexOf('rows.push(h("div", { className: "ma_field", key: "echo" }'),
  )
  assert.notEqual(echoBlock, '', 'the mirror should be one readable block')
  assert.match(echoBlock, /className: "ma_status"/, 'the state is stated, not left to a control position')
  assert.match(echoBlock, /className: "ma_dot", "data-state": echoOn \? "serving" : undefined/, 'and carries the same dot the other cards use')
  assert.match(echoBlock, /echoOn \? t\("telegramEchoOn"\) : t\("telegramEchoOff"\)/, 'a dot alone says nothing to a screen reader')
  assert.match(echoBlock, /echoOn \? t\("telegramEchoDisable"\) : t\("telegramEchoEnable"\)/, 'the button names what pressing it will do')
  assert.match(echoBlock, /className: "ma_button"/, 'and looks like every other action on the page')
  assert.match(echoBlock, /disabled: echoBusy/, 'a slow Host must not take a second press')
  assert.match(echoBlock, /if \(configured\)/, 'a row with no bot behind it would store a value nobody reads')
  assert.equal(
    echoBlock.includes('role: "switch"'),
    false,
    'the switch role would promise a switch, and none is drawn',
  )

  for (const table of [
    client.slice(client.indexOf('const en = {'), client.indexOf('const ru = {')),
    client.slice(client.indexOf('const ru = {')),
  ]) {
    for (const key of ['telegramEchoLabel', 'telegramEchoHint', 'telegramEchoOn', 'telegramEchoOff', 'telegramEchoEnable', 'telegramEchoDisable', 'telegramEchoFailed']) {
      assert.equal((table.match(new RegExp(`\\b${key}:`, 'g')) ?? []).length, 1, `each dictionary names ${key} once`)
    }
  }

  assert.match(host, /echo: await readTelegramEcho\(ctx\.credentials\)/, 'the status route should report the stored grant')
}

// The gesture switches are one list on both sides. A key the card can toggle
// and the Host does not store — or the reverse — would be a switch that lies.
{
  const keysOf = (source) => {
    const match = source.match(/GESTURE_FLAG_KEYS = \[([^\]]+)\]/)
    assert.ok(match, 'the gesture flags should be one list')
    return match[1].split(',').map((part) => part.trim().replace(/^['"]|['"]$/g, ''))
  }
  const keys = ['edgeSwipe', 'swipeAnywhere', 'rightPanelSwipe', 'trackpadSwipe', 'backInApp', 'settingsSwipe']
  assert.deepEqual(keysOf(client), keys, 'the card lists every gesture switch')
  assert.deepEqual(keysOf(host), keys, 'the Host stores the same switches, in the same order')
  assert.match(host, /mobile-access\/ui-gestures/, 'the switches live on their own record')
  assert.match(host, /gestures: await readGestureFlags\(ctx\.credentials\)/, 'the status route reports them')
  assert.match(host, /action !== 'gestures'/, 'the save route answers only this action')
  assert.match(client, /action: "gestures"/, 'the card posts that action')
  assert.match(client, /function readStoredGestures\(/, 'startup reads the switches on their own route')
  assert.match(host, /methods: \['GET', 'POST'\]/, 'that route answers a GET of the flags as well as the save')
  assert.match(client, /installNavigationGestures\(ctx\)/, 'the page installs the gesture component')
  assert.match(client, /"mobile-access: drawer swipe"/, 'and keeps it on the effect the edge swipe already had')
  // Below 768px the shell opens the right session panel at 100vw. The Find N6
  // cover is about 423 CSS px wide, so that fullscreen panel stays. From 600px
  // (the gap before the inner screen's ~873px) the open panel keeps the right
  // half. A shut panel must not squeeze the chat.
  const sheet = client.slice(client.indexOf('const css = `'), client.indexOf('function ensureStyles'))
  const gated = sheet.slice(sheet.indexOf('@media (min-width:600px)'))
  assert.ok(gated.startsWith('@media (min-width:600px)'), 'half width is gated on the viewport')
  assert.equal(sheet.slice(0, sheet.indexOf('@media (min-width:600px)')).includes('50vw'), false, 'the folded cover keeps the shell fullscreen width')
  assert.match(gated, /\[data-sidebar-drawer\] \[data-sidebar-right-panel="fullscreen"\]\{--dsh-sidebar-right-panel-width:50vw !important\}/, 'a wide drawer panel is half a viewport, over the shell\'s inline width')
  assert.match(gated, /:has\(\[data-sidebar-right-panel="fullscreen"\]\[data-sidebar-right-open\]\)/, 'the chat column shrinks only while that panel is open')
  assert.match(gated, /grid-template-columns:0px minmax\(0,1fr\) 50vw !important/, 'the frame\'s inline tracks give the panel the right half')
  assert.match(sheet, /prefers-reduced-motion:reduce/, 'a reduced-motion page does not ease the squeeze')
  assert.match(gated, /min-width:600px\) and \(horizontal-viewport-segments:2\)/, 'an unfolded foldable with a vertical hinge uses its segments, and only once the cover width is passed')
  assert.match(gated, /env\(viewport-segment-width 1 0, 50vw\)/, 'the right segment wins, and half a viewport remains where the hinge is not reported')
  // Settings sections are found by role and attribute. A CSS-module class would
  // go stale on the next shell build and the gesture would silently do nothing.
  assert.match(client, /\[role="dialog"\]\[data-shortcut-modal="settings"\]/)
  assert.match(client, /button\[type="button"\]/)
  assert.match(client, /aria-current/)
  for (const table of [
    client.slice(client.indexOf('const en = {'), client.indexOf('const ru = {')),
    client.slice(client.indexOf('const ru = {')),
  ]) {
    for (const key of [
      'gesturesTitle', 'gesturesIntro', 'gesturesOn', 'gesturesOff', 'gesturesEnable', 'gesturesDisable', 'gesturesFailed',
      'gesturesEdgeLabel', 'gesturesEdgeHint', 'gesturesAnywhereLabel', 'gesturesAnywhereHint',
      'gesturesRightPanelLabel', 'gesturesRightPanelHint',
      'gesturesTrackpadLabel', 'gesturesTrackpadHint', 'gesturesBackLabel', 'gesturesBackHint',
      'gesturesSettingsLabel', 'gesturesSettingsHint',
    ]) {
      assert.equal((table.match(new RegExp(`\\b${key}:`, 'g')) ?? []).length, 1, `each dictionary names ${key} once`)
    }
  }
}

// Muting starts in the chat or workspace menu and is read by both halves. The
// two sides are separate strings in separate files, so the shared route, the two
// action names and every localized sentence are asserted rather than assumed.
{
  // The route is one string in two files: a card posting to a path the Host does
  // not answer would show a menu row that always fails.
  const hostRoute = host.match(/NOTIFICATION_ROUTE_PATH = '([^']+)'/)?.[1]
  const clientRoute = client.match(/const MUTE_ROUTE = "([^"]+)"/)?.[1]
  assert.equal(hostRoute, '/api/mobile-access/notifications', 'the Host answers a mute route of its own')
  // The page spells routes relative to the document base, as every route here does.
  assert.equal(clientRoute, hostRoute.replace(/^\//, ''), 'the page posts to the same route')
  assert.match(host, /methods: \['GET', 'POST'\]/, 'the route reads the list as well as changing it')

  // The two actions and the two kinds are the vocabulary both sides share. A
  // third action would be a request the Host refuses; a missing one, a button
  // that does nothing.
  for (const action of ['mute', 'unmute']) {
    assert.match(client, new RegExp(`action: .*?"${action}"|"${action}"`), `the page sends ${action}`)
  }
  assert.match(host, /readMuteRequest/) // validation is shared, not duplicated
  for (const kind of ['session', 'workspace']) {
    assert.match(client, new RegExp(`kind: "${kind}"`), `the page mutates a ${kind}`)
  }

  // The menus: structured contributions to the shipped Session and Workspace
  // menus, with an icon the overlay can resolve, and the two actions in the order
  // the row actions already use.
  const menus = client.slice(
    client.indexOf('function registerNotificationMenus('),
    client.indexOf('/**\n\t\t * One publication as a card: state dot, link, copy and retry buttons, QR.'),
  )
  assert.notEqual(menus, '', 'the plugin should contribute one menu function')
  assert.match(menus, /target: "session"/, 'the chat menu gets the mute row')
  assert.match(menus, /target: "workspace"/, 'the workspace menu gets one too')
  assert.match(menus, /order: 350/, 'the chat row sits with the row actions')
  assert.match(menus, /order: 250/, 'the workspace row sits between reveal and delete')
  assert.match(menus, /ctx\.contextMenus\.register|menus\.register/, 'the contribution goes through the menu service')
  assert.match(menus, /failureLabel: t\("notifyMutedFailed"\)/, 'a failed press is reported, not swallowed')
  // The Telegram mirror reads the same record, or a muted chat would keep
  // copying its prompts and answers into the bound chat.
  assert.match(host, /readMuted: \(sessionId\) => mutedNow\(sessionId\)/, 'the bot runtime is given the mute reader')
  assert.match(host, /readTeamHidden: \(\) => \{[\s\S]*hiddenTeamWorkspace\(\)/, 'the bot runtime is given the team-workspace hide')
  for (const key of ['mobile-access.bell-off', 'mobile-access.bell']) {
    assert.match(client, new RegExp(`key: "${key.replace('.', '\\.')}"`), `the icon key ${key} is registered`)
  }
  assert.match(client, /ctx\.slots\.inject\("contextMenu\.icon"/, 'glyphs register in the menu icon seat')
  // The client manifest must compose the package whose service it injects: a
  // bundle declaring `contextMenus` without the package mounts against nothing.
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-context-menu'), 'the menu package is declared')
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-workspace'), 'the workspace holes are declared')
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-directory-picker-browse'), 'the browse dialog package is declared')
  assert.match(client, /directory\.browser\.web/, 'add workspace opens the in-app directory browser')
  for (const hole of [
    'conversation.hero.workspace.directoryFlow',
    'sidebar.workspaces.directoryFlow',
    'workspace.picker.directoryFlow',
  ]) {
    assert.ok(client.includes(hole), `the client occupies ${hole}`)
  }
  assert.ok(manifest.files.includes('mute.js'), 'the published bundle carries the mute record module')

  // The row marker: the trailing cell of a muted chat, drawn from the same list.
  const marker = client.slice(
    client.indexOf('function MutedChatMark('),
    client.indexOf('/** Bell glyph: drawn twice'),
  )
  assert.match(marker, /if \(typeof isMuted !== "function" \|\| isMuted\(sessionId\) !== true\) return null/, 'an audible chat draws nothing at all')
  assert.match(marker, /useMuteRevision\(\)/, 'and a mute change redraws the row')
  assert.match(client, /ctx\.slots\.inject\("sidebar\.session\.row\.trailing"/, 'the mark lives in the trailing seat')
  assert.match(client, /notifyMutedMark/, 'with a sentence a screen reader can read')

  // The notifier consults the list before a banner, including one held for its
  // preview, and the overlay injects the same reader the marker uses.
  const notifier = client.slice(
    client.indexOf('function AnswerNotifier('),
    client.indexOf('/** The session list hook only exists'),
  )
  assert.match(notifier, /if \(muted\(row\.id\)\) continue;/, 'a finished turn of a muted chat is skipped')
  assert.match(notifier, /if \(muted\(id\)\) \{[\s\S]{0,160}pending\.current\.delete\(id\)/, 'a mute arriving during the preview wait drops it')
  assert.match(notifier, /if \(muted\(row\.id\)\) return;/, 'and the sender re-checks before it draws')
  assert.match(client, /isMuted: \(sessionId\) => isMutedSession\(sessionId, workspaceSnapshotOf\(ctx\)\)/, 'the overlay injects the workspace-aware reader')

  // The settings card: it draws only from a Host that reports the block, offers
  // every workspace and every muted chat, and posts exactly one mutation.
  assert.match(client, /applyMuteFacts\(body\.notifications\)/, 'the status route feeds the page copy')
  assert.match(client, /body\?\.notifications !== undefined && body\?\.notifications !== null/, 'an older Host without the block draws no card')
  const card = client.slice(
    client.indexOf('function MutedCard('),
    client.indexOf('/** Phone glyph for the settings navigation row'),
  )
  assert.notEqual(card, '', 'the card is one component')
  assert.match(card, /facts\.workspaceList\.map/, 'every workspace gets a switch')
  assert.match(card, /facts\.mutedChats\.map/, 'every muted chat gets a restore button')
  assert.match(card, /postMute\(change\)/, 'one request per press')
  assert.match(card, /notifyMutedProblem/, 'a record the Host cannot read is reported, not hidden')

  // Every new sentence exists once in both dictionaries, and every key the code
  // asks for is defined: a missing key renders as the key itself on a phone.
  const en = client.slice(client.indexOf('const en = {'), client.indexOf('const ru = {'))
  const ru = client.slice(client.indexOf('const ru = {'), client.indexOf('const css = `'))
  const keys = [...new Set([...client.matchAll(/t\("(notify(?:Mute|Muted|Unmute)[A-Za-z]*)"\)/g)].map((match) => match[1]))]
  assert.ok(keys.length >= 12, 'the feature names its sentences')
  for (const key of keys) {
    assert.equal((en.match(new RegExp(`\\b${key}:`, 'g')) ?? []).length, 1, `the English dictionary names ${key} once`)
    assert.equal((ru.match(new RegExp(`\\b${key}:`, 'g')) ?? []).length, 1, `the Russian dictionary names ${key} once`)
  }
  // The two kinds of toast read differently on purpose: a chat and a workspace
  // are different things to say.
  assert.match(en, /notifyMuteChatDone: "This chat is muted"/)
  assert.match(en, /notifyMuteWorkspaceDone: "This workspace is muted"/)
}


// The menu contributions, exercised rather than matched: the resolver is the
// place a stale or misaddressed action would show, and the run callback is where
// the wrong chat or workspace would be written.
{
  const source = client.slice(
    client.indexOf('function registerNotificationMenus('),
    client.indexOf('/**\n\t\t * One publication as a card'),
  )
  assert.notEqual(source, '', 'the menu registration should be one function')
  const registrations = []
  const notices = []
  const posted = []
  const workspaceSnapshot = { items: [{ workspaceId: 'w1', sessionIds: ['chat-1'] }] }
  const ctx = {
    effect: (run) => { run(); return () => {} },
    contextMenus: {
      register: (contribution) => { registrations.push(contribution); return () => {} },
      notify: (text, success) => { notices.push({ text, success }) },
    },
    get: () => ({ list: { getSnapshot: () => workspaceSnapshot } }),
  }
  const t = (key) => key
  // The mutable page copy and the two helpers the resolver reads, handed in the
  // way the module closure holds them.
  const facts = { sessions: [], workspaces: [], effective: [], workspaceList: [], mutedChats: [] }
  const isMuted = (sessionId, snapshot) => {
    if (facts.sessions.includes(sessionId)) return true
    if (facts.workspaces.length === 0) return false
    for (const workspace of snapshot?.items ?? []) {
      if (facts.workspaces.includes(workspace.workspaceId) && workspace.sessionIds.includes(sessionId)) return true
    }
    return facts.effective.includes(sessionId)
  }
  const postMute = async (change) => { posted.push(change); return { ok: true } }
  const register = new Function(
    'ctx', 't', 'muteFacts', 'isMutedSession', 'workspaceSnapshotOf', 'postMute',
    `${source}\nreturn registerNotificationMenus;`,
  )(ctx, t, facts, isMuted, () => workspaceSnapshot, postMute)
  register(ctx, t)

  assert.equal(registrations.length, 2, 'one contribution for the chat menu, one for the workspace menu')
  assert.deepEqual(registrations.map((entry) => entry.target), ['session', 'workspace'])
  assert.equal(new Set(registrations.map((entry) => entry.id)).size, 1, 'one plugin, one contribution id per target')
  for (const contribution of registrations) {
    assert.equal(typeof contribution.resolve, 'function', 'a contribution resolves actions, it does not render')
    assert.equal(typeof contribution.order, 'number', 'and is placed among the shipped rows')
  }

  const sessionMenu = registrations.find((entry) => entry.target === 'session')
  const workspaceMenu = registrations.find((entry) => entry.target === 'workspace')
  const [muteChat] = sessionMenu.resolve({ sessionId: 'chat-1', displayTitle: 'Alpha' })
  assert.equal(muteChat.label, 'notifyMuteMenu', 'an audible chat offers the mute')
  assert.equal(muteChat.icon.key, 'mobile-access.bell-off', 'with the crossed bell')
  assert.equal(muteChat.failureLabel, 'notifyMutedFailed', 'a failed press has words of its own')
  await muteChat.run()
  assert.deepEqual(posted.pop(), { action: 'mute', kind: 'session', id: 'chat-1' })
  assert.deepEqual(notices.pop(), { text: 'notifyMuteChatDone', success: true })
  facts.sessions.push('chat-1')
  const [unmuteChat] = sessionMenu.resolve({ sessionId: 'chat-1', displayTitle: 'Alpha' })
  assert.equal(unmuteChat.label, 'notifyUnmuteMenu', 'a muted chat offers the way back')
  assert.equal(unmuteChat.icon.key, 'mobile-access.bell', 'with the plain bell')
  await unmuteChat.run()
  assert.deepEqual(posted.pop(), { action: 'unmute', kind: 'session', id: 'chat-1' })
  assert.deepEqual(notices.pop(), { text: 'notifyUnmuteChatDone', success: true })

  // A workspace mute is its own row on the workspace target, not a chat mute for
  // every chat it holds.
  const [muteWorkspace] = workspaceMenu.resolve({ workspaceId: 'w1', path: '/w', displayTitle: 'W' })
  assert.equal(muteWorkspace.label, 'notifyMuteMenu')
  await muteWorkspace.run()
  assert.deepEqual(posted.pop(), { action: 'mute', kind: 'workspace', id: 'w1' })
  assert.deepEqual(notices.pop(), { text: 'notifyMuteWorkspaceDone', success: true })
  facts.workspaces.push('w1')
  const [unmuteWorkspace] = workspaceMenu.resolve({ workspaceId: 'w1', path: '/w', displayTitle: 'W' })
  assert.equal(unmuteWorkspace.label, 'notifyUnmuteMenu')
  // The chat of that workspace resolves as muted through the membership helper,
  // which is what the row marker and the notifier use too.
  const [mutedByWorkspace] = sessionMenu.resolve({ sessionId: 'chat-1', displayTitle: 'Alpha' })
  assert.equal(mutedByWorkspace.label, 'notifyUnmuteMenu', 'a chat of a muted workspace is muted too')
}

// The card renders and posts: the two lists, the per-row buttons and the one
// request each button makes. Hooks are stubbed, so this is the markup and the
// callbacks, not the state machine React drives.
{
  const source = client.slice(
    client.indexOf('function MutedCard('),
    client.indexOf('/** Phone glyph for the settings navigation row'),
  )
  assert.notEqual(source, '', 'the card should be one component')
  const posted = []
  const notices = []
  const React = {
    useState: (initial) => [initial, () => {}],
    useRef: (initial) => ({ current: initial }),
    useEffect: () => {},
  }
  const h = (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat() })
  const facts = {
    sessions: ['chat-muted'],
    workspaces: ['w2'],
    effective: ['chat-muted', 'chat-of-w2'],
    workspaceList: [
      { id: 'w1', title: 'Open', muted: false },
      { id: 'w2', title: 'Silent', muted: true },
    ],
    mutedChats: [{ id: 'chat-muted', title: 'Alpha' }],
    problem: undefined,
  }
  const t = (key) => key
  const postMute = async (change) => {
    posted.push(change)
    return { ok: true, notifications: facts }
  }
  const MutedCard = new Function(
    'React', 'h', 'muteFacts', 'postMute', 'useMuteRevision', 't',
    `${source}\nreturn MutedCard;`,
  )(React, h, facts, postMute, () => 0, t)
  const tree = MutedCard({ t })
  const texts = []
  const buttons = []
  const walk = (node) => {
    if (node === null || node === undefined) return
    if (Array.isArray(node)) { for (const child of node) walk(child); return }
    if (typeof node !== 'object') { texts.push(String(node)); return }
    if (node.type === 'button') buttons.push(node)
    walk(node.children)
  }
  walk(tree)
  for (const key of ['notifyMutedTitle', 'notifyMutedWorkspacesLabel', 'notifyMutedChatsLabel', 'notifyMutedHint', 'Open', 'Silent', 'Alpha']) {
    assert.ok(texts.includes(key), `the card shows ${key}`)
  }
  assert.equal(buttons.length, 3, 'a button per workspace and one for the muted chat')
  const byLabel = (label) => buttons.filter((button) => button.children.includes(label))
  assert.equal(byLabel('notifyMutedMute').length, 1, 'the audible workspace offers to mute')
  assert.equal(byLabel('notifyMutedUnmute').length, 2, 'the muted workspace and the muted chat offer to unmute')

  byLabel('notifyMutedMute')[0].props.onClick()
  await Promise.resolve()
  assert.deepEqual(posted[0], { action: 'mute', kind: 'workspace', id: 'w1' })
  // The unmute buttons come in row order: the muted workspace first, then the
  // muted-chats block, whose rows are chats.
  const unmute = byLabel('notifyMutedUnmute')
  unmute[0].props.onClick()
  await Promise.resolve()
  assert.deepEqual(posted[1], { action: 'unmute', kind: 'workspace', id: 'w2' })
  unmute[1].props.onClick()
  await Promise.resolve()
  assert.deepEqual(posted[2], { action: 'unmute', kind: 'session', id: 'chat-muted' })
}

console.log(`client: ${states.length} host states, ${verdicts.length} check verdicts — OK`)
