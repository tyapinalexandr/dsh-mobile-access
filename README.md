# Mobile access

English | [Русский](README.ru.md)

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
`icon-maskable-512.png`, `apple-touch-icon.png` icons and both favicons. Chrome
fetches those without the cookie, and a `401` on the manifest cancelled the
install. They are identical for every visitor and carry no data, so they answer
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

## Answer notifications

Every finished chat turn raises one notification titled after the chat. The
same page code runs in the Desktop window, in a browser tab on this machine and
in the tailnet tab on a phone, so one switch covers all three.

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
the Home screen (16.4 and later). Everywhere the page itself must stay open:
this is not a service-worker push subscription, and a closed tab cannot
announce a turn.

On the Desktop the window already holds notification permission (the app grants
non-media permissions to its own document), so the card opens with the switch on
and no prompt. That is only the document-level permission, though: macOS and
Windows still decide separately whether the application itself may show a
banner, and on a machine where that was never allowed the notification is
accepted by the page and dropped by the system. The card says so inside the
Desktop window and points at the system settings. Allow **DeepSeek Harness**
there and reload. The switch is stored per browser origin in `localStorage`, not
in the profile, so each device keeps its own choice.

## Configuration

| Setting | Default | Meaning |
| --- | --- | --- |
| `DSH_MOBILE_HTTPS_PORT` | `8443` | HTTPS port `tailscale serve` and `tailscale funnel` publish on. Read by the Host half at activation. |
| `DSH_MOBILE_LAN_PORT` | `8443`, then `8080`, `8899`, then any free port | Port of the local-network listener, in order of preference. Set it to pin one port, for a firewall rule that only knows that number. |
| `MOBILE_ACCESS_GOOGLE_CLIENT_ID` | none | OAuth client id of a Google **Web application**. Empty disables the sign-in, and the Internet card says so. Usually set through the Settings form instead; a value saved there outranks this one. |
| `MOBILE_ACCESS_GOOGLE_CLIENT_SECRET` | none | That client's secret. Used only in the server-side code exchange, never in the browser. Same precedence as the id. |
| `MOBILE_ACCESS_GOOGLE_EMAILS` | none | Comma- or space-separated Google addresses that may sign in. Anybody else is refused after Google has identified them. |
| `MOBILE_ACCESS_ALLOW_IPS` | empty | Client addresses that may start a sign-in. A request already carrying a session, and the return hop from Google, are outside the list. Empty admits every address. |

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
  `service "directoryPicker" has been registered at …`. Auto resolves the picker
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
- The tokenized link is only valid for this app process. Restarting the app
  publishes a fresh handler and a fresh token.
- Changing the `connection` row's config (for example while another plugin is
  installed) restarts Connection and this plugin with it. The tailnet entry is
  restored automatically, but `/api/mobile-access` answers 404 briefly in
  between (one sample showed the gap lasting a couple of seconds).

## Limitations

- Notifications come from the open page, so a closed tab or a sleeping phone is
  silent; there is no background push.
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
