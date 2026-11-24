# Mobile access

English | [Русский](README.ru.md)

Opens this DeepSeek Harness GUI from a phone or another computer on the same
Tailscale tailnet, with the full app: sessions, tasks, agents, files.

Access is tailnet-only. There is no LAN or public listener; `tailscale serve`
terminates TLS on this machine's tailnet name and forwards to the local GUI
listener, which keeps binding to loopback.

## What it does

On activation the Host half:

1. waits until the web listener reports its port,
2. reads this node's name from `tailscale status --json` (`Self.DNSName`),
3. adds `<node>.<tailnet>.ts.net:<port>` to Connection's `trustedHosts` and
   asks Connection whether that authority is now admitted,
4. obtains the tokenized link from `webserver/entry-url`,
5. runs `tailscale serve --bg --yes --https=8443 http://127.0.0.1:<port>`,
6. exposes the entry link through the owner-only Fetch route
   `/api/mobile-access`.

Steps 3 and 4 happen before the handler is published: a link that fails the
trust check would answer 403, so Settings reports the reason instead.

Step 3 happens at runtime, not in the bundle patch: a patch on the
`connection` row would replace that row's whole config and reload the web
transport on every recomposition, which is what the initial install did.

Step 4 replaces Connection's `authenticatedUrl`, which was removed in
0.2.2-rc.2. The Token provider contributes the launch token to
`webserver/entry-url`; this plugin passes its own entry path there, keeps the
contribution that carries exactly one token for its authority, and republishes
nothing else.

On deactivation it removes its handler again
(`tailscale serve --https=8443 off`). Handlers on other ports are untouched.

## The link

The link is this process's launch token appended to `/mobile`, for example
`https://<node>.<tailnet>.ts.net:8443/mobile?token=…`. That page sends the
browser on to the root URL with the same token, which is exchanged for an
HTTP-only cookie and removed from the address bar, so the phone stays signed in
for 30 days.

The `/mobile` step is what makes opening the link from a camera app or a chat
client work. Connection sets that cookie with `SameSite=Strict`, so a root-URL
request started by another app is a cross-site navigation and the browser
withholds the cookie the token exchange just set; the follow-up request would
answer `dsh web authentication required`. Loading a page from our own origin
first turns the follow-up into a same-site navigation, which does send the
cookie. Bookmarking the plain root URL after the first sign-in avoids the extra
step.

The `/mobile` document is answered from a `webserver/request` listener, before
route selection and admission, and only for the published authority (plus
loopback). Every route now defaults to `auth: 'required'`, and the trust fence
rejects an untrusted `Host` even on an anonymous route, so a named route could
not serve it; serving it only for the published authority keeps it from
answering arbitrary hosts. The document is constant and reads the query string
itself, so no request data reaches the markup.

Anyone who has that link can use this workspace until the app restarts, and
Tailscale still requires the phone to be signed in to your tailnet. Share it
only through a channel you trust.

## Where to find it

**Settings → Mobile access** shows the state, the link, a copy button and a QR
code. Scan the QR code with the phone's camera.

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
| `DSH_MOBILE_HTTPS_PORT` | `8443` | HTTPS port `tailscale serve` publishes on the tailnet. Read by the Host half at activation. |

Ports already claimed by another `tailscale serve` handler are refused by the
CLI; pick a free one with the environment variable and restart the app.

## Requirements and side effects

- Tailscale running and signed in on this machine, with HTTPS enabled for the
  tailnet.
- The `tailscale` CLI at `/usr/local/bin`, `/opt/homebrew/bin`, the Tailscale app
  bundle, or on `PATH`.
- The plugin adds `<node>.<tailnet>.ts.net:<port>` to Connection's
  `trustedHosts` array as soon as it knows the tailnet name, and confirms the
  grant with Connection's own `webserver/authorize` before publishing. That is
  what lets the forwarded, non-loopback `Host` through. The entry stays for the
  lifetime of the process; nothing else is overridden. The array is not part of
  the documented `connection` surface, so a release that stops honouring it is
  reported in Settings rather than hidden behind a 403.
- The bundle patch pins the directory picker to its **browse** face and
  disables the shipped `directory-picker-auto` row. Auto resolves the picker
  once at boot from the bind host and `connection.allowsRemoteAuthorities`; at
  that moment the trusted-host list is still empty, so it always mounted the
  native face, whose dialog lives in the Desktop window and can never finish on
  a phone. The browse face serves listing and folder creation over RPC and
  needs no host display, so "add workspace" works from the phone and in any
  browser tab. The cost: the Desktop window gets the in-app directory browser
  instead of the macOS Finder dialog. Removing the `disabled: true` patch and
  the two `directory-picker-browse` rows restores the shipped behaviour.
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
- One node, one port: the bundle does not manage other machines' tailnets.
- The link is not revocable without restarting the app (the token lives in
  memory only).
- `tailscale serve` must remain the TLS terminator; if you front the GUI with
  another proxy, add that authority to `trustedHosts` yourself.
