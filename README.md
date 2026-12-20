# Mobile access

English | [Русский](README.ru.md) | [中文](README.zh.md)

Opens this DeepSeek Harness GUI from a phone or another computer, with the full
app: sessions, tasks, agents, files. There are three independent publications:

- **Local network** — plain HTTP on this machine's private IPv4 address, for a
  phone on the same Wi-Fi. No Tailscale needed.
- **Tailnet** — `tailscale serve` terminates TLS on this machine's tailnet name
  and forwards to the local GUI listener, which keeps binding to loopback.
- **Internet** — `tailscale funnel` on the same tailnet name and port, reachable
  from anywhere. This half demands a Google sign-in: its link is the sign-in
  page, never a launch token.

The two Tailscale links sign the browser in as this device's owner, so treat
them like a password. The internet one signs in the Google account named in
`MOBILE_ACCESS_GOOGLE_EMAILS`.

## What it does

On activation the Host half waits until the web listener reports its port, then
publishes all three from that port: the Wi-Fi listener, the tailnet handler, and
Funnel on top of it.

**Local network.** It picks this machine's private IPv4 address (`10/8`,
`172.16/12`, `192.168/16`, preferring `en0`), opens its own HTTP listener on the
first free port from `8443`, `8080`, `8899`, then asks the operating system for
one, and forwards every request and every protocol upgrade to
`127.0.0.1:<port>`. The `Host` header is passed through untouched, so the
`<address>:<port>` the browser sent is what the trust fence and the cookie
audience judge.

Why a listener of its own: the harness web server binds one concrete address and
refuses a wildcard, and patching its `host` would replace the row's whole config
and reload the transport on every recomposition. So this plugin leaves it on
loopback and bridges the network side itself.

**Tailnet.** It reads this node's name from `tailscale status --json`
(`Self.DNSName`), adds `<node>.<tailnet>.ts.net:<port>` to Connection's
`trustedHosts`, and runs
`tailscale serve --bg --yes --https=8443 http://127.0.0.1:<port>`.

**Internet.** It then runs the same command as
`tailscale funnel --bg --yes --https=8443`, which reuses that handler and opens
it to the internet. Funnel is applied after every `serve`, because a plain
`serve` for a funnelled port silently downgrades it, and the result is read back
from `serve status --json`: `funnel` can report success while `AllowFunnel`
still lacks the port, and the card must not promise a link that does not exist.
Funnel only publishes ports `443`, `8443` and `10000`, so a serve port outside
that set stays tailnet-only and the card says so.

**All three.** For each authority it first adds the entry to `trustedHosts`,
asks Connection whether that authority is now admitted, and only then obtains the
tokenized link from `webserver/entry-url`; a link that fails the trust check
would answer 403, so Settings reports the reason instead of handing it out. The
two tokenized links arrive through the owner-only Fetch route
`/api/mobile-access`; the public link it reports is the sign-in page and carries
no token at all.

`trustedHosts` is edited at runtime, not in the bundle patch: a patch on the
`connection` row would replace that row's whole config and reload the web
transport on every recomposition, which is what the initial install did.

The link comes from `webserver/entry-url`, which replaces Connection's
`authenticatedUrl` (removed in 0.2.2-rc.2). The Token provider contributes the
launch token to that event; this plugin passes its own entry path there, keeps
the contribution that carries exactly one token for its authority, and
republishes nothing else.

On deactivation it closes the local-network listener, turns Funnel off for the
port it funnelled (`tailscale funnel --https=8443 off`) and removes its tailnet
handler (`tailscale serve --https=8443 off`). Handlers on other ports are
untouched, and the plugin never runs `funnel reset`, which would wipe them.

## The link

The two Tailscale and Wi-Fi links are this process's launch token appended to
`/mobile`:

- `http://<address>:<port>/mobile?token=…` on the local network,
- `https://<node>.<tailnet>.ts.net:8443/mobile?token=…` on the tailnet.

That page sends the browser on to the root URL with the same token, which is
exchanged for an HTTP-only cookie and removed from the address bar, so the phone
stays signed in for 30 days.

The public link is not that shape: it is
`https://<node>.<tailnet>.ts.net:8443/mobile/login`, and it holds no secret.

Any request that arrives through Funnel from an address outside this tailnet is
answered by the gate below before any handler sees it:

- the two sign-in hops (`/mobile/login` and `/mobile/oauth/callback`) pass,
- a `GET`/`HEAD` navigation to anything else is redirected to the sign-in page,
- everything else — an API call, a module, an upload, a websocket — is refused
  with `401` until the request carries a signed session cookie.

One exception: the files a browser needs before it will offer to install the
page as an app — `manifest.webmanifest`, the `icon-192.png`, `icon-512.png`,
`icon-maskable-512.png`, `apple-touch-icon.png` icons and both favicons. When
DS-Bot is installed, its branding points the index at its own manifest and
icons under `/ds-bot/`, and those six files are exempted too. Chrome fetches
them without the cookie, and a `401` on the manifest cancelled the install.
They are identical for every visitor and carry no data, so they answer
anonymously; the address list still applies, and `/` and `/mobile` still need a
session.

So the launch token is worthless on the public authority: the exchange at `/?token=`
is a request from the internet, it is not a sign-in hop, and it never reaches the
Token provider. A leaked tokenized link buys nothing from outside; it still works
for a device in your tailnet or on the same Wi-Fi, where the gate does not apply.

The manifest itself is answered by this plugin rather than by the frontend. The
shipped file paints the installed window white (`background_color`) and tints its
frame white (`theme_color`), which is the light band an installed app shows around
a dark page, and nothing can rewrite those bytes at request time — the frontend
serves the file itself. So the one path is answered from a listener with
`background_color` and `theme_color` set to `#151517`, DSH's own dark base; change
`DARK_BACKGROUND` in `index.js` to pick another colour. The window's colour is
read before the page loads, so it cannot follow the in-app theme switch: it is
always the dark value, and a light theme gets a dark frame.

The same colour is declared in `<head>` as `theme-color`, which is what a running
window and a browser tab read — two tags, one per scheme, because a browser takes
the first tag whose `media` matches and always takes the first tag at all when it
ignores `media`. The dark one is first for that reason. The entry document at
`/mobile` carries the same pair and paints itself with `light-dark()`, so the
moment it is on screen is neither a white flash nor unreadable text.

Two more things are injected into the app's index, which is otherwise a static
file: `viewport-fit=cover` in the existing viewport tag, so the layout reaches
under the home indicator on a phone, and a rule painting the `html` canvas plus
`body { padding-bottom: env(safe-area-inset-bottom) }`. The app paints `body`,
never the root, so without that rule the strip under the home indicator is the
browser's own background. The root colour follows the theme plugin's own
`data-ds-theme-source` marker, so an in-app choice outranks the operating system.

The desktop app needs the same rule for the opposite reason. On macOS the window
is translucent and the page clears its root to `transparent`, so the native
vibrancy shows through and the strip above the app's own boxes is bare material —
a lighter, warmer band across the top of the window. The app's own rule for that
is weaker than `:root[data-platform="darwin"]`, and this sheet is injected before
the app's stylesheets, so the root colours are restated under that scope: the top
strip takes the same theme colour as the rest of the window, in both themes and
for both an explicit choice and the system one. An opaque root does hide the
vibrancy behind the app, which is the point — the sidebar keeps its own translucent
wash over it.

Tailscale always writes `x-forwarded-for` with the address it accepted the
connection from, and overwrites any value the client sent, so that header is what
both the allow list and the public/internet decision read. `x-real-ip` is passed
through untouched and deliberately ignored, and so is `tailscale-user-login`:
Funnel does not require a tailnet identity, so a header it never guarantees
cannot be the fence.

The `/mobile` step is what makes opening the link from a camera app or a chat
client work. Connection sets that cookie with `SameSite=Strict`, so a root-URL
request started by another app is a cross-site navigation and the browser
withholds the cookie the token exchange just set; the follow-up request would
answer `dsh web authentication required`. Loading a page from our own origin
first turns the follow-up into a same-site navigation, which does send the
cookie. Bookmarking the plain root URL after the first sign-in avoids the extra
step.

An installed Chrome app has no bookmark to fall back on: it opens its manifest's
`start_url`, which is `./`, so its first navigation is `/`, and the operating
system starts it rather than a link on this site — the same cross-site report,
and the same bare `forbidden` in a window with nothing to click. That one
navigation is therefore sent on to `/mobile` as well, with its query string, so
the entry document loads and its own reload is same-origin. Only a top-level
navigation is diverted; a subresource request for `/` is not an app starting up
and is left as it was.

The `/mobile` document is answered from a `webserver/request` listener, before
route selection and admission, and only for a published authority (plus
loopback). Every route now defaults to `auth: 'required'`, and the trust fence
rejects an untrusted `Host` even on an anonymous route, so a named route could
not serve it; serving it only for the published authorities keeps it from
answering arbitrary hosts. The document is constant and reads the query string
itself, so no request data reaches the markup.

The two tokenized publications do not share a session: the cookie audience is the
origin over HTTPS and the bare `host:port` over HTTP, so the LAN browser holds its
own `dsh-auth-…` cookie, keyed to the LAN address and port. Changing the LAN port
(another program taking `8443`, a network change) means signing that phone in
again with the new link.

### Google sign-in

The internet half has no password of its own: it uses the Google account that
owns the workspace. The Host is a plain OAuth client of Google's authorization
code flow with PKCE, so the client secret never leaves this machine and the code
is bound to the verifier generated for that one sign-in.

1. `/mobile/login` sets a `Path=/mobile` cookie holding the state, the nonce and
   the PKCE verifier, then redirects to Google with `prompt=select_account`.
2. `/mobile/oauth/callback` reads that cookie, checks the state, exchanges the
   code for an ID token, and verifies the token's audience, issuer, expiry,
   `email_verified` and that the address is in `MOBILE_ACCESS_GOOGLE_EMAILS`.
3. Only then does it set the session cookie: signed with a secret this plugin
   keeps in the credential store, `HttpOnly`, `SameSite=Lax` (the return from
   Google is a top-level GET), `Secure` when the request came over TLS, and
   scoped to that one authority. It lasts 30 days. The answer is a `303` to
   `/mobile`, not to `/`: the hop from Google is a cross-site navigation, and
   Connection's browser-trust fence refuses a cross-site `GET /` with a bare
   `forbidden` before this plugin sees the request. The entry document then
   navigates to `/` on its own, which is same-origin and admitted.

The session authenticates as this device's owner, the same Peer the token
provider hands out, because this workspace has one owner.

Register the OAuth client in Google Cloud Console as a **Web application**. No
JavaScript origin is needed; the one authorized redirect URI is
`https://<node>.<tailnet>.ts.net:8443/mobile/oauth/callback` — exactly this
scheme, host, port and path, because Google compares it as a string.

#### Filling in the client

Settings → **Mobile access** → **Google sign-in** takes the client ID and the
client secret, so neither has to be put into an environment file by hand:

- **Save** writes both values to the credential store, which outranks the
  environment; the sign-in uses them on the next tap of the link, with no
  restart and no republish. The card shows the URI above, ready to copy.
- An empty **Client secret** field keeps the stored secret, so the form cannot
  erase it by accident; an empty **Client ID** clears that value.
- **Check** sends the pair to Google's token endpoint with a deliberately
  unusable authorization code. Google authenticates the client before it looks
  at the code, so the answer distinguishes an unknown client ID, a wrong secret,
  and an accepted client. It does **not** prove that the redirect URI is
  registered — only a real sign-in does that.

The secret is never sent back to the browser: the form reports that one is
stored, plus the provider's masked preview. `MOBILE_ACCESS_GOOGLE_CLIENT_ID` and
`MOBILE_ACCESS_GOOGLE_CLIENT_SECRET` still work as fallbacks, which suits a
headless install; the card says when a value comes from the environment.

Saved values land in the credential store, `~/.dsh/.credentials.yaml` (mode
`600`), under the references `MOBILE_ACCESS_GOOGLE_CLIENT_ID` and
`MOBILE_ACCESS_GOOGLE_CLIENT_SECRET`. That file is where a secret belongs, so it
is not written into the profile's `cordis.patch.yml`, and the secret is never
logged or sent back to the browser. Deleting those two lines removes the client
and leaves the sign-in unconfigured until it is entered again.

### Client allow list

`MOBILE_ACCESS_ALLOW_IPS` narrows who may start a sign-in: a request from an
address it does not name and that carries no session gets `403` with a page
naming the address and the setting, and never reaches a handler. It exists to
keep a publication under test private, not to authenticate anybody — the Google
account is what decides who gets in.

Comma- or space-separated IPv4 addresses and CIDR ranges are accepted. A request
without `x-forwarded-for` did not cross a proxy (loopback, or the local-network
bridge) and is never checked, and a tailnet address is admitted without being
listed, so the tailnet and Wi-Fi links keep working untouched.

Two requests are deliberately outside the list: the return hop from Google, and
any request that already carries a valid session cookie. A phone on a mobile
network can be handed a different address in the middle of a sign-in, and
fencing those two left the browser on a bare `forbidden` straight after the
account was chosen. The list therefore gates who may begin, and the account
Google admitted keeps working when the address changes.

**An empty value removes the list** — every address reaches the sign-in page.
That is the intended end state once the Google sign-in is the only gate you want.

### Security

Either tokenized link grants this workspace to whoever holds it until the app
restarts. The tailnet one additionally requires the phone to be signed in to your
tailnet; the local-network one requires only that the phone can reach this machine
on the same network. On a network you do not trust — a café, a hotel, a shared
office LAN — use the tailnet link.

The internet half is different in kind: it never accepts a link. Whoever opens it
must prove a Google account in `MOBILE_ACCESS_GOOGLE_EMAILS`, and until they do
they see only the sign-in page. With that variable naming one address there is
exactly one person who can enter from the internet, and no shared secret to leak,
forward or forget.

The local-network hop is plain HTTP, with no TLS. Anyone who can observe that
network can read the token in the first request and everything the page sends
afterwards, so the link is no safer than the Wi-Fi it travels over. Plain HTTP
is also not a secure browser context, which degrades two things: the clipboard
API may be missing, so the copy button reports that it could not copy (the link
itself stays selectable), and dragging files into the chat cannot hash them with
`crypto.subtle`. Everything else works as on loopback.

## Where to find it

**Settings → Mobile access** shows a card per publication — **Local network**,
**Tailnet** and **Internet** — each with its own state and link. The two
tokenized cards also have a copy button and a QR code: scan the QR code with the
phone's camera, or open the link there. A card whose publication failed shows the
reason and a retry button; the three fail independently, so a machine without
Tailscale still has a working Wi-Fi link, and a tailnet without Funnel keeps its
tailnet link.

The Internet card has no QR code — a launch token in a QR code that a camera
cannot scope to your VPN is not something to put on a screen — and says what
answers its visitors: the sign-in state, the admitted client addresses, and the
security note that everyone who signs in as that Google address becomes the
owner. When the sign-in is not configured the card still lists the link but
names the missing variable on it: that link answers nothing but a page saying
the sign-in is not configured.

Below the Internet card sits **Google sign-in**: the client ID and client secret
fields, **Save** and **Check**, the masked preview of a stored secret, and the
redirect URI to copy into Google Cloud Console. This card is how the sign-in is
configured; the environment variables remain the fallback for a headless
install.

## The panel on a phone

On a phone the shell hands the sidebar over as a modal drawer over the screen
rather than as a column. It holds what the wide layout holds: the chat list, new
sessions, workspaces, plugins and the rest of the commands. A swipe from the left
edge opens it, a swipe back closes it, and picking a chat closes it too. The
angle threshold keeps an ordinary vertical scroll from opening it, and the
fingertip-wide edge zone keeps it from taking horizontal scrolling away from the
content. That edge swipe can be turned off; the wider gestures are the next
section.

The plugin keeps no drawer state of its own: it reads the attributes the shell
publishes (`data-sidebar-drawer`, `data-sidebar-collapsed`) and calls the shell's
`layout.toggleSidebar()`. That is why the same gesture works in a browser tab, in
the Desktop window and in any future wrapper around this HTTPS page, with no
second copy of the panel.

### Chat files on a phone

A file named in the chat opens on a phone in the same preview the desktop
window uses: the link on the file chip and in the answer text opens the right
sidebar. On a narrow cover it stays fullscreen, which is the shell's own panel.
The Oppo Find N6 cover is 1140×2616 at 431 ppi, about 423 CSS px wide in portrait,
and half of that cannot be read. From 600 CSS px, still under the shell's 768 px
column, the open panel takes the right half and the chat stays on the left. The
inner screen is 2248×2480 at 412 ppi, about 873 CSS px wide in portrait, so the
shell already draws that column. When the browser also reports two horizontal
viewport segments, the panel takes the right segment. The header of that panel now
carries a **Download** button — the only place a file can be taken off the
phone.

The preview had no download before: saving a file was reachable only through a
context menu, and a phone has no gesture that opens one — the menu answers the
right button, the context-menu key or `Shift+F10`, and none of those exists on a
touchscreen. The shipped cell in that header is the desktop "open in" control,
which draws nothing on a remote page, so the space was simply empty.

The button is an ordinary link to `api/mobile-access/file?path=…`. This plugin
streams that file with no size cap. The page's session still authenticates it:
an exact Fetch route answers only the owner. The shared `api/file` route, the
one images use, stops at the image byte limit (50 MiB) and answers 413, which
a browser's download shelf shows as the site being unavailable. A scripted read
is also capped (32 MiB) and would pull the file through the page; this link does
neither. The link names the file, which the route URL would otherwise call `file`.

The button is absent where nothing could serve it: a relative path, a network
prefix, or a page that is neither HTTP(S) nor the Desktop `dsh-app://app/`
scheme. On a narrow screen only the glyph remains, and the target stays 32×32 px
so a thumb finds it.


## Gestures and Back

**Settings → Mobile access → Gestures and Back** holds six switches. All of
them start on, and each one takes effect immediately: turning it off removes
that gesture's listeners, and turning it back on puts them back, without a
reload. They are stored on their own record (`mobile-access/ui-gestures`), so
saving the bot token or the account list cannot change them.

- **Swipe from the left edge** is the gesture described above. With the wider
  swipe turned off, it behaves exactly as it did before: a shut drawer opens
  only from the left strip, an open one closes from anywhere on its mask. While
  Settings is open it does not run, so the list cannot open under the dialog.
  Turning this switch off stops a right swipe in the leftmost 28px from opening
  the list, even when swipe-anywhere stays on. A left swipe that starts there
  still closes a list that is already open.
- **Swipe anywhere** opens the chat list with a right swipe that starts in the
  middle of the screen, and closes it with a left swipe. The same thresholds
  apply. A code block, a table, or any other horizontal scroller that still has
  room in that direction keeps the gesture, and so does a text field or a text
  selection. In an iPhone Safari tab the leftmost 24px is left to the system,
  whose Back the in-app history answers; the rightmost 24px is left to the
  system’s Forward. On a wide window the same swipe opens and closes the
  sidebar. The frame carries `data-sidebar-collapsed` only while that column is
  shut; an open column is the frame around `data-rightbar-col`. The shell has no
  `data-sidebar` attribute. With a chat on screen, a left swipe that starts in
  the rightmost 28px (outside the system Forward band on iPhone Safari) opens the
  session panel through `sidebarRight.toggleExpanded()`
  — the plugin never calls `layout.openRightbar` or `closeRightbar`. When both
  panels are open, a left swipe closes the left column first (phone and wide). On
  a narrow screen with the right panel open, a right swipe from the session
  panel’s left 28px closes that panel (the guaranteed close strip). Pop-up layers (`role="dialog"`
  with `aria-modal`, menus and model pickers) block list gestures. On a wide window, when both panels
  are open, a left swipe from the middle still closes the left column first
  (plan M1 — intentional). The right session panel's left 28px is the
  guaranteed close strip on narrow screens. If `sidebarRight` appears late
  (~3s after load), the panel gestures still catch up via polling.
- **Swipe from right to left** opens the session panel when a chat is on screen. The swipe can start at the right edge, in the middle of the screen, or as two fingers on a trackpad. Turning this switch off stops that swipe from opening the panel. A swipe to the right still opens the chat list, and a swipe that closes a panel already open still does.
- **Trackpad swipe** is two fingers. Fingers moving right open the sidebar,
  fingers moving left close it. The listener calls `preventDefault` only once
  that horizontal gesture has been recognised, so an ordinary vertical scroll
  of the feed is not cancelled. One flick is one gesture: the inertial tail is
  ignored, and the next swipe is recognised straight away, including straight
  after a vertical scroll. While the switch is on, `overscroll-behavior-x: none` is set on the
  document so the browser does not treat the same flick as its own Back; it is
  removed when the switch goes off.
- **Back inside the app** is installed only in an installed app (a home-screen
  icon, a standalone window) and in a phone browser narrower than 768px. The
  Desktop window and a wide browser tab keep the ordinary Back. Back closes
  one top layer: a pop-up, Settings, the chat list, or the right session
  panel. A chat opened from that list returns to the list. It does not create
  a new chat, and chat switches are not a stack. On Android an open drawer is
  closed by the system Back even when it is the first thing opened after
  launch. With nothing left to close, Back is the browser's own. Forward is
  the browser's own again.
- **Toast swipe.** The banner the shell shows at the top — the one after a
  chat is archived, and the other toasts of that kind — dismisses on a
  horizontal swipe left or right. A vertical drag still scrolls, and a press
  that starts on the banner's own button (undo, filter) is left to that button.
- **Settings sections**, while Settings is open, moves to the next section on a
  left swipe and to the previous one on a right swipe, including the trackpad.
  The first and last sections stop there. The chat list does not open underneath
  the dialog. The buttons are found by role and attribute (`nav` inside the
  settings dialog, `aria-current` on the active one) and lined up with the
  public `settings.section` ledger sorted by `order`. The `plugins` entry is
  skipped, so a swipe does not open the plugins panel or close Settings. If
  that ledger and the buttons differ in length, or a future shell changes the
  markup, the gesture does nothing rather than guessing.

A horizontal gesture never opens the chat list while Settings is open. The
section gesture and the list gesture do not both run for one flick.


## Answer notifications

Every finished chat turn raises one notification titled after the chat. The
same page code runs in the Desktop window, in a browser tab on this machine and
in the tailnet tab on a phone, so one switch covers all three.

The title names the chat and the body carries the opening words of the answer
itself, taken from the `turnOutline` projection the session list already holds:
the newest entry's response preview, which the Host collapses and clips to a
rail card. A turn that ends without assistant text falls back to the plain
sentence from the card. Because the finished flag and the preview travel on two
streams, a chat with no preview yet is held for at most 1.5 s and then announced
with the plain sentence rather than not at all. A chat that starts another turn
within that moment keeps its held notification to itself, so the announcement
never describes a turn the user has already moved past.

**Settings → Mobile access → Answer notifications** holds the switch (on by
default), asks the browser for permission when it has not decided yet, and has a
**Send a test** button that shows exactly what an answer looks like.

The notifier is an overlay entry that reads the session list the shell already
keeps live, so a notification fires on the `running` → idle edge of a main chat.
Three cases stay silent:

- the chat the user is reading in a focused window,
- a subagent or child session finishing,
- a session that appears in the list already idle (that is a reload, not an
  answer).

Clicking a notification focuses the window and opens that chat.

On iOS and iPadOS the browser only delivers notifications for a page added to
the Home screen (16.4 and later). For a page that is closed, minimised or
asleep, turn on **Background delivery** in the same card (see below).

Android Chrome refuses the page the `Notification` constructor — `Illegal
constructor. Use ServiceWorkerRegistration.showNotification() instead.` — so the
plugin serves a small service worker at `/sw.js` and shows the notifications
through it. The worker intercepts no fetches and caches nothing; it only draws
the notification and reports the click back to the open page. A worker needs a
secure context, so the HTTPS link (tailnet or Funnel) or `localhost` is required:
on the plain Wi-Fi address (`http://192.168.…`) the browser refuses to register
one and the page keeps the direct path. **Send a test** states which of those
happened instead of showing nothing.

### Muted chats and workspaces

The `…` menu of a chat has **Mute notifications**, and the same action is on the
context menu of a workspace row for the whole workspace. A muted chat keeps both
halves silent at once: the page draws no banner and the Host sends no push, so
the phone stays quiet too. Approval requests and `ask_user_question` prompts are
muted with the answers — the operator asked that this chat not wake them, and a
confirmation is still that chat speaking. A small crossed bell marks the row while
the mute is on, and the chat still shows as unread in the list.

A workspace mute covers every chat the workspace accounts for, including one
created after the mute. Unmuting brings back exactly those chats: a chat muted on
its own stays muted, because the two lists are separate entries in the record.

The list lives on the Host in the `mobile-access/notifications` record, so the
phone, every browser and the Desktop window obey the same choice. **Settings →
Mobile access → Muted chats and workspaces** shows a switch per workspace and a
restore button per muted chat, and reports a record it cannot read; such a record
reads as "nothing is muted", because a phone that hears nothing while the
settings say it should is the worse failure. The page reads the list on load and
whenever it returns to the foreground, and its menu rows report the state without
a round trip, so a mute pressed there applies to the next finished turn.

The Telegram mirror follows the same list. A muted chat or workspace is not
copied into Telegram, including a session with no bound chat, whose prompt and
answer would otherwise reach every account on the allowlist. A prompt written in
Telegram is still answered: that is a reply to the operator waiting in that chat,
not a notification. Approval requests and questions keep their buttons there too,
because they are what the chat has to answer.

### Background delivery (Web Push)

**Background delivery** in the notifications card makes the Host send the
notification itself, through the browser's push service. It arrives with the page
closed, the window minimised, the tab discarded or the phone asleep, which is the
half the page cannot cover. There is nothing to press: the page subscribes itself
while loading as soon as the browser allows notifications and the switch is on,
and repeats that every time it comes back if the system revoked the subscription
in between. **Send a background test** proves the path end to end without waiting
for a turn.

The Host hands out the public VAPID key on request, before the first subscription
(the `key` action of the `mobile-access/push` route). The key used to appear only
after a subscription existed, so subscribing was impossible from the start; the
loop is closed now, and the record holding the keypair is minted on that first
request.

It needs the HTTPS address — the tailnet or Funnel link — because both the
service worker and the Push API are secure-context features, and it needs the
browser's notification permission. The plain Wi-Fi address offers neither.

The listener behind this sits on `session/event`, and it has to ask for it
`global`: a session publishes its events through a carrier tagged with its own
scope, and Cordis drops a tagged listener whose context belongs to no such scope.
This bundle owns no session, so without the flag the listener mounts, receives
nothing, and every push disappears while the page-open path keeps working — the
failure looks exactly like a broken push service. `test/gate.mjs` asserts the
subscription and that a finished turn really reaches the endpoint.

A turn whose page is open still belongs to the page: it knows whether the chat is
being read and its click opens the chat directly. So the Host holds its push for
2.5 s and sends it only if the page did not report that it already showed the
answer. Both notifications carry the same tag, so even a duplicate collapses into
one banner.

A prompt is announced separately, and on purpose. A finished turn is not the only
thing worth waking a phone for: an approval request or a question from
`ask_user_question` blocks the turn, sometimes for hours, and nothing ends — so
the finished-answer push never fires for it. That is how a question with two
options once sat unanswered in a window whose screen had gone to sleep. The Host
now listens on `approval/request` and `user-questions/request` and pushes a banner
naming the tool and its reason, or the question with up to three of its options.

The two prompt listeners are prepended, because the Telegram bot further down the
same waterfall settles a prompt itself when a chat is bound; appended, the
notification would arrive after the decision and wake a phone for a question that
no longer needs an answer. Prepending does not take the decision: every path,
including each skip, still settles the request by handing `next()` on. The same
2.5 s grace as a finished turn applies, but it measures something else: not a page
reporting it drew the banner, since the page draws none for a prompt, but whether
the prompt is still waiting at all. One answered within the grace was answered by
someone already looking at it, and a banner about a modal that is already gone is
noise; one still waiting after that belongs to nobody at a screen, which is the
case this exists for. A decision that takes longer and lands while the operator is
watching costs one redundant banner, and that is the cheaper mistake of the two.
A subagent's prompt is skipped: it is a step inside a parent turn, not the
operator's to answer. The tag is per chat (`dsh-prompt:<chat>`), so a second
prompt replaces the first banner for that chat while a press still opens the right
one.

The banner wording is English, like the rest of this file's pushed sentences: the
Host has no locale to consult — a locale service exists only in the client — so a
guessed language would be worse than a consistent one. What the prompt itself says
is quoted verbatim, and that is the part the operator reads.

The VAPID keypair and the subscriptions live in the credential store
(`mobile-access/push`); the private key never leaves this machine and is never
reported to a browser. A push service that answers `404` or `410` has forgotten
the subscription — the browser was wiped or revoked it — and that row is dropped
from the record on the spot. There are no extra npm dependencies: the RFC 8291
encryption and the ES256 VAPID token use `node:crypto` only.

On the Desktop the window already holds notification permission (the app grants
non-media permissions to its own document), so the card opens with the switch on
and no prompt. That is only the document-level permission, though: macOS and
Windows still decide separately whether the application itself may show a
banner, and on a machine where that was never allowed the notification is
accepted by the page and dropped by the system. The card says so inside the
Desktop window and points at the system settings. Allow **DeepSeek Harness**
there and reload. The switch is stored per browser origin in `localStorage`, not
in the profile, so each device keeps its own choice.

## Telegram bot

**Settings → Mobile access → Telegram bot** turns this workspace into a Telegram
bot: every message you send the bot becomes a turn in the chosen chat, and the
answer arrives there, with the thinking process and the approval prompts shown
in the same conversation.

Create the bot with [@BotFather](https://t.me/BotFather) (`/newbot`), copy the
token it prints, and paste it into the card. **Save and connect** asks Telegram
who the bot is before storing the token, so a wrong paste is refused there
instead of failing silently later. The token is stored through the credentials
store on this machine and is shown again only as a masked preview — the bot id
and the last four characters.

Then name the accounts allowed to talk to it: **Allowed Telegram accounts** takes
one numeric id per line, `#` starts a comment. Send `/start` to
[@userinfobot](https://t.me/userinfobot) to learn your own id. The list is
**closed by default**: with no ids the bot answers nobody, and an id that is not
in the list gets no reply. Private chats only — in a group, supergroup or
channel the whole workspace would be visible to every member, so the bot stays
silent there. An allowlist that cannot be read stays closed as well: nothing is
sent and nothing runs.

An id removed from the list stops receiving anything on the next message, not on
the next restart: the answer of a turn that is already running is dropped, the
thinking bubble stops, and a confirmation or a question for that chat is left to
the other front ends. A message from a group or a stranger makes no Bot API
call. A button press from a stranger gets only an empty `answerCallbackQuery`:
that answer stops the spinner and carries no text. The chat itself cannot show
whether the account was refused or the token never connected; the **Delivery**
line on the card is what says which.

Once a token is saved the card also shows **Delivery**: the address Telegram
dials. A bot with a valid token and no delivery answers nothing, which looks
exactly like a broken token, so this line states which of the two is missing:

- **Telegram delivers to this Host**, with the receiver URL — the webhook is
  registered and points here.
- **No webhook yet** — nothing is registered for this bot.
- **Delivery is not arranged:** and the reason — no public address, a refused
  `setWebhook`, a secret that cannot be stored. The line names which, because
  only some of them are worth retrying.

**Check** asks Telegram where it delivers, which is the one question this Host
cannot answer about an arrangement it did not make: a webhook left by another
machine or an earlier run answers *Telegram delivers to another address* with
that URL. Saving the token again takes the webhook back.

Pasting a token for a **different** bot withdraws the previous bot's webhook and
registers it for the new one, along with its chat menu button; a regenerated
token for the same bot keeps both in place, because Telegram identifies the bot
by the number before the colon in the token. A network failure while talking to
the Bot API is reported with the token replaced by `<token>` in the stored
message, so a log line or a card never repeats the secret.

Delivery needs an HTTPS address with a certificate Telegram accepts on port
`443`, `80`, `88` or `8443`. The plugin prefers
`MOBILE_ACCESS_TELEGRAM_WEBHOOK_BASE` when it is set, and otherwise uses the
Funnel authority it has already proved reachable; that authority is added to
`trustedHosts` before the webhook is registered, because the Connection fence
would refuse the delivery otherwise. The address may carry a path prefix, which
is useful when a reverse proxy mounts this Host under one. With a domain and a
public address of your own — a router port forward or a VPS with a proxy —
set the variable and the Host is reachable without Tailscale.

The receiver answers `200` before it dispatches, so a slow turn never makes
Telegram redeliver the same update; the secret Telegram must present in
`X-Telegram-Bot-Api-Secret-Token` is generated once and kept in the
`mobile-access/telegram-webhook` credential.

### What the chat can do

| Command | Meaning |
| --- | --- |
| `/new` | start a new chat |
| `/workspace` | choose a registered workspace and start a new chat there |
| `/stop` | cancel the running turn |
| `/model` | pick a model, its thinking level when the model offers one, then fast mode when the provider offers it for that model |
| `/access` | permission mode for the bound chat; only while `permissionPresets` is composed |
| `/status` | the chat in effect, its model, context window, thinking, fast mode, and what it is doing; a **Chat settings** button opens `/settings` |
| `/settings` | a short card for this chat, then the same buttons: context window (global per model), agent mode, teamwork, model and permission mode |
| `/chats` | list this machine's chats and switch to one |
| `/archive` | list the archived chats; picking one restores it and switches to it |
| `/restart` | restart the desktop app; only while a restart is available |
| `/help` | the command list |

The order is the order of the command menu and of the buttons under the help
text: what a turn needs first, then what describes it, then the lists and the
help. `/restart` sits just before `/help` when it is present, and it is not one
of those buttons.

When DS Bot's **Hide team workspace** switch is on, `/chats` and `/archive`
leave out the chats of that workspace, and `/workspace` leaves out the workspace
itself. The chat this conversation is already bound to stays in the list. The
switch is read each time a list is drawn; a Host that does not answer lists
every chat.

`/settings` stays one message and is edited in place, including after **Refresh**.
The card is the chat title, `area:` and the directory, then one line
`Name · window · effort · fast` (the window, the effort and `fast` only when
that fact is present), then the access value, the agent mode as DSH names it,
and agent teamwork on or off. It does not prefix Chat, Model, Access or Agent
mode, and it does not say that the window and fast mode are shared across chats.
The buttons under the card are unchanged.

Choosing from a list removes that list: chats (including another page), the
archive, workspaces, models, a thinking level, fast mode, access and its
confirmation, and agent modes. The bot deletes the message. The button toast
names what was chosen: "Now working in" plus the chat title, the same for a
restored archive chat, "New chat in" plus the workspace name, and fast mode on
or off plus the model name. When Telegram will not delete the list — the
message is older than 48 hours, or the call fails for any other reason — the
bot edits it down to one short line and does not tell the chat, or the log,
that the delete failed. Turning a page leaves the list where it is. Context tiers open by replacing the
`/settings` text; the choice writes `/settings` back into that same message.
Changing the agent mode edits the `/settings` message that opened the list and
deletes the list. It does not turn the list into a second settings card. A
workspace create that fails — the folder could not be attached, it is missing,
or the Host refused — leaves that sentence on the same message. The button was
already answered with "creating", so deleting the menu would hide the failure.

If the Host does not expose the workspace registry, `/workspace` answers that the
list is unavailable (in Russian: «недоступно»). The command stays in the menu;
only the registry list is refused.

`/restart` is published only while another plugin's `appRestart` service reports
that a restart can run (`status().available === true`). The bot reads that
service with `ctx.get` and does not require it: without the plugin the menu,
`/help` and every other command stay as they are. When the answer changes, the
menu is sent to Telegram again; an update that finds the same set does not call
`setMyCommands` a second time.

`/access` and the **Access** row at the bottom of `/model` appear only while
`permissionPresets` is composed. The bot looks it up with `ctx.get` and reads
`catalog().options` in catalog order; the tick follows the bound Session's
`permissions.currentValue` projection. Only **Read only** and **Workspace write**
apply at once; every other catalog preset — **Full access**, **Auto review EXP**,
and anything profile-specific — asks for confirmation with the mode named in the
question. **Cancel** leaves the message as “Cancelled. Permission mode: …” with
the current mode and drops the buttons. If `setPreset` reports a different `currentValue` than requested,
the answer names the mode in effect, what was requested, and that DSH applied a
different one. A failed `setPreset` puts the full Host text (and the cold-session
hint when it applies) on the message; the callback popup stays within Telegram's
200-character limit. On a cold
Session the bot wakes it with
`sessionController.selectModel` using the current `modelSelection.next` and
retries `setPreset` once; if that still fails, the Host's error is shown with a
hint that the chat must be active. Host refusals (for example when `auto` is not
admitted) are shown as the Host wrote them.

Sending `/restart` while it is available asks "Restart DSH? Running turns will
be interrupted." with one button, **Yes, restart**. The press answers the
button, says **Restarting…**, remembers the chat (`mobile-access/telegram-restart`,
the chat id, the time and the process id), and only then calls `restart({ via: 'telegram' })`.
After the app is back, the next start of the bot tells that chat "DSH is back
online" and deletes the note. If that send does not get through, the next
update the bot handles tries again. A note that still names this process is left in
place and not announced: the app has not restarted yet. A note older than ten
minutes is deleted with nothing sent. A restart that returns a refusal, or throws, deletes the note too
and sends the reason, so the next start does not claim the app just came back.
Typing `/restart` when the service is missing or reports itself unavailable
answers "Restart is unavailable:" plus the reason, and does not restart anything.
The two fixed reasons the restart plugin reports, and the sentence that names
an executable it could not find, are shown in Russian when the chat is Russian.
Any other reason is passed through as the plugin wrote it.

A plain message becomes a prompt, and the answer arrives as a rich message —
Markdown, tables and formulas — which holds 32 768 characters against the 4 096
of ordinary text, so an answer usually arrives whole. A body the platform
refuses, or one that is too long even for that, is split into ordinary messages
instead of being cut.

While the model thinks, the chat shows the reasoning in an ephemeral bubble that
is replaced as new text arrives; the bubble disappears on its own, and the answer
that follows is a real message. Buttons under a message switch chats, pick a
model, answer an approval or choose a question option; a menu remembers what its
buttons index for thirty minutes, after which it says it is out of date instead
of acting on a stale choice. The model menu may add a third step after the
thinking level: when the provider's live catalog says the chosen model has fast
mode, the bot offers **On** and **Off**. That choice is written only to the
provider's `modelOptions` for that model id in the settings namespace the LLM
directory names; nothing else in the profile — no API key or other fields — is
read or changed. A revision conflict is retried once; a second failure leaves the
settings untouched and says so in the chat.

Photos and documents are sent to the model as attachments (a caption becomes the
prompt text), staged through the same upload service the Desktop window uses. The
Bot API caps what a bot may download at 20 MB, so a larger file is refused in the
chat before any transfer.

Approval prompts and user questions appear in the chat for the Agents bound to
it, with the tool name and the reason, and the press answers the waiting tool
call. A prompt for an Agent no chat is bound to goes to the other front ends, so
the Desktop window keeps working. The bot never answers a question by guessing:
an approval nobody pressed keeps waiting until the turn's request ends the wait by
aborting its signal, and a multi-select question accepts a typed reply naming the
options.

### Mirroring to Telegram

The **Mirror to Telegram** row copies into the chat what would otherwise stay
in a window: a prompt typed in any client other than this bot, and the final
answer of that turn, together with the typing indicator and the live draft. It
is for the case where the work happens in the desktop window but you want to
follow it from a phone. With the mirror off, a prompt written in Telegram is
still answered in that chat; the window's prompt, indicator, draft and answer
stay there. A chat whose notifications are muted is not mirrored, and neither is
a chat of a muted workspace: the mute list is the same one that silences banners
and push.

The row is drawn the way the answer notifications are: a dot and the sentence
**Mirroring is on** or **Mirroring is off**, and below them one button that names
the next action — **Turn on** or **Turn off**. A green dot means the mirror is
working.

The mirror is off by default and lives in a record of its own
(`mobile-access/telegram-echo`), so saving the token or the account list leaves
it alone, and one left on survives a restart. It is read on every message rather
than when the bot connects, so turning it on takes effect on the next one.

A chat bound to a Session (`/new`, `/chats`, `/archive`) is mirrored only for
that Session, and only while its account stays on the allowlist. A Session with
no binding — usually one started in the desktop window — sends its prompt and its
final answer to every account on that list, in the order the list stores them.
Removing an account stops delivery to it. A bound chat that lost its access is
not replaced by another account.

An approval and an `ask_user_question` go to the same place: the bound chat, or,
when nothing is bound, every account on the list. An answer from any of those
chats settles the request once, and the buttons in the others go away. A
subagent's request is not announced and its turn is not mirrored: it is a step
inside the parent turn, not a decision of its own.

A message the **bot itself** sent from Telegram is not
mirrored back, or every prompt would arrive in the chat twice. The answer to
that prompt still arrives when the mirror is off: otherwise the bot would go
mute in its own chat. Injected context, a goal continuation round, a plan-mode
note and a skill invocation are user-role messages too, but nobody typed them,
so they are left out.

One answer arrives, the last one: a turn that ran tools logs several assistant
messages, and the chat gets only what speaks to the operator. This is the same
rule the push notification uses. A turn that ended without an answer says so in
a line of its own, and a cancel or a failure names its reason.

An attached file has no prose, so the mirror names it — "File: report.pdf" or
"Image: screen.png" — by the name the sender gave it.

#### The header above a message

A phone shows one chat and nothing else, so every mirrored message opens with
the same facts the desktop window keeps in its status bar, as one ordinary line:

```text
🟢 answer • demo • cursor • grok-4.7 • 500k • high • fast
```

A prompt uses a blue disc and the word "prompt"; an answer uses a green disc and
the word "answer". After that come the workspace folder, the provider, the model
id, the context window and the thinking level. `fast` is added only when fast
mode is on. The line is body text: no heading, no highlight and no quote. The
wording of the two kind-words comes from the same table as the rest of the bot's
messages, so the header speaks the reader's language.

Each value is read from the place that owns it rather than guessed: the folder
name from the `workingDirectory` projection (the path itself stays on `/status`),
the model from `modelSelection`, the window from the measured `contextPressure`,
the thinking level from the model catalog, and fast mode from the provider's own
settings. A value that is genuinely unknown is printed as `unknown` instead of
being filled in with something plausible. Fast mode is the exception: its word
appears only while the mode is on, so a model with no such switch, a switch that
is off and one that cannot be read all leave the line as it is — `/status` names
each of those states for what it is.

A new chat has no context window until its first request: the Host has not
measured one yet, and the header says so rather than inventing a number.

A turn started in the desktop window reaches the chat without any message from
you, so the header's language comes from the record the bot wrote the last time
you spoke to it rather than from that turn: the language sits beside the chat
binding (`mobile-access/telegram-chats`) and survives a restart, because
otherwise the first mirror after a restart would speak English. A record written
before languages were stored reads as it is — no binding is lost.

### The Mini App

The page is served at `/mobile/app` by this Host. The **Open** button in the bot's
row in the chat list reaches it only when the bot's Main Web App points at that
path: the button takes its address from the Main Web App, which is a @BotFather
setting the Bot API cannot write. The button beside the input field is a
different one — it belongs to this plugin and opens the command list, because
without it the commands are reachable only through `/help`.

The page is not a second client: it checks that the launch was signed by this bot
and that the sender is on the allowed list, and then points you back to the chat,
where the work happens.

Telegram carries the signed launch parameters in the fragment of the URL, which a
server never sees, so the page is served to anyone who knows the address and its
verdict comes from a second request the page makes: the Host verifies the HMAC
signature over the sorted fields with the bot token as the key, refuses a launch
older than a day, and then applies the allowlist. The page displays the answer in
words; no part of the verdict is decided in the browser, and a refused launch is
logged by reason, never with the payload. A verdict the page displays is always a
settled one: a launch that fails verification says so and sends you back to the
chat, instead of leaving the window in a check that will not finish.

The page speaks the language of the person who opened it, by the same rule the
chat follows: the `language_code` Telegram reports for them. A launch that does
not verify is answered in English, because nothing about an unsigned payload is
trusted — not even a field that would only change the wording.

The input-row button is written together with the webhook: the token is already
checked by then, and nothing else is a reason to spend a Bot API call on it. The
list it opens is `setMyCommands`: `/new`, `/stop`, `/model`, `/status`,
`/settings`,
`/chats`, `/archive` and `/help`, in English and the same list in Russian, in
the order they are used. `/access` is inserted after `/model` while
`permissionPresets` is composed, and removed when it is not. `/restart` is
inserted before `/help` in both languages while a restart is available, and
removed again when it is not; the same set is not published twice. `/start` is not in the list: Telegram sends it when
someone opens the chat, but it prints the same help text `/help` does, so the only
thing it would add is an extra entry. If Telegram refuses the button, the delivery
still counts as working and the registration is retried on the next health beat.

The **Open** button in the chat list is not this one: it leads to the bot's Main
Web App, which is set only in @BotFather, under *Bot Settings → Configure Mini
App*. The plugin neither writes it nor can: the Bot API has no method for it. For
the button to open the Mini App, the Main Web App has to name the page itself —
`https://<node>.<tailnet>.ts.net:8443/mobile/app`. A bare `/mobile` is the phone's
sign-in page: it redirects to `/` straight away, and that requires a browser
session, which Telegram's webview does not have, so it answers `401`. Without a
Main Web App the page at `/mobile/app` is reachable only by link, and a link
opened outside Telegram carries no signed launch.

## Configuration

| Setting | Default | Meaning |
| --- | --- | --- |
| `DSH_MOBILE_HTTPS_PORT` | `8443` | HTTPS port `tailscale serve` and `tailscale funnel` publish on. Read by the Host half at activation. |
| `DSH_MOBILE_LAN_PORT` | `8443`, then `8080`, `8899`, then any free port | Port of the local-network listener, in order of preference. Set it to pin one port, for a firewall rule that only knows that number. |
| `MOBILE_ACCESS_GOOGLE_CLIENT_ID` | none | OAuth client id of a Google **Web application**. Empty disables the sign-in, and the Internet card says so. Usually set through the Settings form instead; a value saved there outranks this one. |
| `MOBILE_ACCESS_GOOGLE_CLIENT_SECRET` | none | That client's secret. Used only in the server-side code exchange, never in the browser. Same precedence as the id. |
| `MOBILE_ACCESS_GOOGLE_EMAILS` | none | Comma- or space-separated Google addresses that may sign in. Anybody else is refused after Google has identified them. |
| `MOBILE_ACCESS_ALLOW_IPS` | empty | Client addresses that may start a sign-in. A request already carrying a session, and the return hop from Google, are outside the list. Empty admits every address. |
| `MOBILE_ACCESS_TELEGRAM_BOT_TOKEN` | none | Bot token from BotFather. Normally saved through the **Telegram bot** card, which outranks this; an empty or malformed stored value is reported as unconfigured, so the bot stays stopped instead of half-working. |
| `MOBILE_ACCESS_TELEGRAM_WEBHOOK_BASE` | none | HTTPS address Telegram should dial for the bot — `https://<host>` with an optional path prefix. Takes precedence over the Funnel authority. Read on every health beat, so editing it in `~/.dsh/.env` needs a restart of the app but no re-save of the token. |

`MOBILE_ACCESS_*` are not bootstrap-only names, so they belong in
`~/.dsh/.env` (mode `600`) — the Harness-home layer, which the Desktop app and
the `dsh` CLI both load at start. A value already set in the launching
environment wins over the file, and a value saved through the **Google sign-in**
card wins over both.

The two OAuth values are re-read on every sign-in, so a change takes effect on
the next tap of the link; saving them in Settings needs no restart at all.
`MOBILE_ACCESS_GOOGLE_EMAILS` and `MOBILE_ACCESS_ALLOW_IPS` are read once at
activation: **restart the app after editing those**, and the Internet card
reports a missing value instead of silently publishing a link nobody can use.

Ports already claimed by another `tailscale serve` handler are refused by the
CLI; pick a free one with `DSH_MOBILE_HTTPS_PORT` and restart the app. A
local-network port that is already bound is skipped and the next candidate is
tried; the port actually used is the one in the link, so no configuration is
needed for the common case.

When `DSH_MOBILE_LAN_PORT` is set, that port is the only one tried: if it is
busy the card reports the failure instead of silently moving to a port the
firewall rule does not know. A value that is not a port number is ignored and
the default list applies.

The local-network publication keeps being retried on the slow health beat even
after its failures stop being retried quickly, so a laptop that joins another
network gets its Wi-Fi link back without pressing **Try again**.

## Requirements and side effects

- For the local-network link: nothing but a private IPv4 address on an
  interface (`10/8`, `172.16/12`, `192.168/16`). No Tailscale, no certificate,
  no account. A machine with no such address (only `100.64/10` Tailscale or
  link-local) reports that in Settings and offers no Wi-Fi link.
- For the tailnet link: Tailscale running and signed in on this machine, with
  HTTPS enabled for the tailnet.
- For the internet link: Funnel enabled for this tailnet in the Tailscale admin
  console (the ACL grants `funnel`, and MagicDNS and HTTPS certificates are on),
  an OAuth client typed into the **Google sign-in** card (or supplied through
  `MOBILE_ACCESS_GOOGLE_CLIENT_ID` and `MOBILE_ACCESS_GOOGLE_CLIENT_SECRET`), and
  at least one address in `MOBILE_ACCESS_GOOGLE_EMAILS`. Enabling Funnel on
  `8443` makes this machine reachable from the whole internet on that port,
  which is exactly why the sign-in gate exists.
- The `tailscale` CLI at `/usr/local/bin`, `/opt/homebrew/bin`, the Tailscale app
  bundle, or on `PATH`.
- The plugin adds one entry per published authority to Connection's
  `trustedHosts` array — `<node>.<tailnet>.ts.net:<port>` and
  `<lan address>:<port>` — as soon as each is known, and confirms each grant
  with Connection's own `webserver/authorize` before publishing its link. That is
  what lets the forwarded, non-loopback `Host` through. The entries stay for the
  lifetime of the process; nothing else is overridden. The array is not part of
  the documented `connection` surface, so a release that stops honouring it is
  reported in Settings rather than hidden behind a 403.
- The internet half rides on the tailnet handler: `funnel` for the same port
  replaces its exposure instead of adding a second handler, so the plugin always
  applies it after `serve` and verifies `AllowFunnel` afterwards. It turns Funnel
  off on deactivation. It never runs `funnel reset`, so serve handlers on other
  ports stay as they are.
- The session-signing secret lives in the credential store under
  `mobile-access/session`, created on first use, so the signed-in browsers
  survive a restart. Deleting that record signs everyone out (and invalidates
  the cookies on their next request, not halfway through one).
- The local-network listener is bound to this machine's private address only,
  never `0.0.0.0`, so it is unreachable from a network that address does not
  belong to. It is closed when the plugin is deactivated and when the address it
  was bound to disappears (for example on switching networks).
- The bundle patch pins the directory picker to its **browse** face: it disables
  the shipped `directory-picker-auto` row and adds the browse client surface. The
  plugin mounts the backend half itself, once the patch has been applied and the
  disabled row has finished stopping. A patch row cannot do that: a patch cannot
  wait, and a removed row gives up `directoryPicker` a few turns later, so the
  backend arriving in its place is refused with
  `service "directoryPicker" has been registered at …`. Disabling the adaptive
  row also unloads its browser half, and that half is what occupies the three
  directory-flow holes; an empty hole hides "Add workspace". This bundle's own
  browser half occupies those holes and opens the in-app dialog. Auto resolves the picker
  once at boot from the bind host and `connection.allowsRemoteAuthorities`; at
  that moment the trusted-host list is still empty, so it always mounted the
  native face, whose dialog lives in the Desktop window and can never finish on
  a phone. The browse face serves listing and folder creation over RPC and
  needs no host display, so "add workspace" works from the phone and in any
  browser tab. The cost: the Desktop window gets the in-app directory browser
  instead of the macOS Finder dialog. If the backend does not start, the plugin
  warns, removes the row and keeps the rest of its work running; "add
  workspace" is then left without a browser. Removing the `disabled: true` and
  `directory-picker-browse-surface` rows restores the shipped behaviour.
- While this bundle is enabled, the patch also disables the shipped
  `remote-connection` row. Settings lists every section a plugin registers and
  has no separate hide switch, so **Remote connection** leaves the nav only
  when that plugin is unloaded. The Desktop window already omitted the item; a
  phone and any other browser showed it beside this bundle's own section.
  Unloading the row also stops its QR login, pairing approval, and admission of
  browser cookies it has already issued. This bundle publishes its own links
  and does not call that plugin. The `connection` transport row stays
  untouched. Removing the `remote-connection` `disabled: true` row restores
  the shipped section.
- The tokenized link is only valid for this app process. Restarting the app
  publishes a fresh handler and a fresh token.
- Changing the `connection` row's config (for example while another plugin is
  installed) restarts Connection and this plugin with it. The tailnet entry is
  restored automatically, but `/api/mobile-access` answers 404 briefly in
  between (one sample showed the gap lasting a couple of seconds).

## Limitations

- Without **Background delivery** a page has to be open to notice a finished
  turn, so a closed tab or a sleeping phone is silent. With it, the Host sends the
  notification through the browser's push service and the page may be closed; it
  still needs the HTTPS link (tailnet or Funnel), because a service worker and
  the Push API are secure-context features, and it needs the browser's
  notification permission. On Android the banner itself always comes from the
  service worker at `/sw.js`, which needs HTTPS too — on the plain Wi-Fi address
  the browser will not register one.
- In the Desktop app the operating system applies its own rule for
  **DeepSeek Harness**, separate from the page permission; if that was once
  refused, the banners stay hidden until it is allowed in the system
  notification settings.
- One machine: the bundle does not manage other machines' tailnets or addresses.
- The local-network link only works while the phone is on a network that can
  reach this machine's private address, and only while that address is unchanged.
  Joining another network usually means a new address: the card then shows a new
  link on its own, and the old one stops working.
- The link is not revocable without restarting the app (the token lives in
  memory only). The public link is the exception: revoke it by turning Funnel
  off, by emptying `MOBILE_ACCESS_GOOGLE_EMAILS`, or by deleting the
  `mobile-access/session` credential (which signs every browser out at once).
- The Google sign-in depends on Google being reachable from this machine and on
  the OAuth client staying as registered. Changing the tailnet name, the port, or
  the callback path means editing the authorized redirect URI in Google Cloud
  Console as well; until then the callback is refused and nobody can sign in.
- An installed app (iOS/iPadOS "Add to Home Screen", a Chrome app window)
  installs from the public link, but signing in inside it may not work: an
  installed app does not always share the browser cookie jar with the tab that
  completed the sign-in, so the sign-in can land in Safari and leave the
  installed app outside it. Use the browser tab for the internet link.
- `tailscale serve` must remain the TLS terminator; if you front the GUI with
  another proxy, add that authority to `trustedHosts` yourself.
- The Telegram bot needs an address Telegram can dial over HTTPS on `443`, `80`,
  `88` or `8443`. Funnel supplies one, and so does
  `MOBILE_ACCESS_TELEGRAM_WEBHOOK_BASE`; neither a bare LAN address nor a
  plain-HTTP proxy will do, and the card says so rather than leaving a bot that
  silently receives nothing.
- The bot downloads attachments up to 20 MB — the Bot API limit for bots, not a
  value this plugin chose. A larger photo or file is refused in the chat.
- One chat works in one Session at a time, and a prompt from the chat is queued
  with the Desktop window's turns in the same Session: a phone and a desktop
  typing into the same chat take turns rather than racing.
- The thinking bubble is ephemeral by design (a draft that the platform expires
  after about half a minute). It shows the process while it happens; the
  committed answer arrives as its own message, and an old draft is not part of
  the chat history.
- The Mini App checks the signed launch and the allowlist, then hands you back
  to the chat: it is a launcher, not a second client, so there is no chat UI to
  keep in sync in two places.
- In-app Back dismisses one layer or returns to the mobile chat list, and
  never creates a chat. On Android an open drawer is closed by the system
  Back even when it is the first thing opened after launch. A wide browser
  tab and the Desktop window keep the ordinary Back. The
  top toast, including the one after a chat is archived, dismisses on a
  horizontal swipe; a press that starts on the toast's own button is left to
  that button.

## License

MIT. Copyright (c) 2026 tyapinalexandr.
