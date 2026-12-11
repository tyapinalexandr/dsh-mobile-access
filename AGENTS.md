# Agent notes — dsh-mobile-access

## Telegram `/workspace`

- Command is always published (after `/new` in the menu and in `/help` EN+RU).
- Lists only `workspaceRegistry.list()` in registry order via the same `readArchive` hook as the archive. No path input, no `create({ cwd })`, no registry writes.
- Pagination matches `/chats` (10 per page, `u:` pages, `w:` pick, `n:` page chip for `kind === 'workspaces'`).
- A successful pick calls `sessionController.create({ workspaceId })` without `sessionId`, then `bind`. Re-pick when the bound session is already in that workspace's `sessionIds` is "already here" with no `create`.
- Remembered `workspaceId` per Telegram chat lives in `mobile-access/telegram-chats` under `payload.workspaces` and is merged in `rememberChats` with `knownOf` / `readBindings`.
- `/new` uses the workspace that contains the bound session's id in `sessionIds`; the remembered id is only a fallback when there is no binding or the session is not listed. The hidden team workspace is skipped on both, so `/new` calls `create({})`.
- `session/workspace-attach-failed`: user message EN+RU, no `bind`, previous binding kept.
- If the registry is missing, the bot answers that the list is unavailable (RU: «недоступно»).

## Hidden team workspace

- DS Bot's hide switch is read through `ctx.get('dsBotRoster').hiddenTeamWorkspace()`
  when that service is mounted. No service, or a roster without the method, lists
  every chat. A throw from the reader lists every chat and is warned.
- `/chats` and `/archive` drop sessions in that workspace's `sessionIds`. The chat
  this Telegram conversation is already bound to stays, so it can be left.
- `/workspace` drops that workspace id. `/new` does not create inside it, including
  when the bound session or the remembered id points there.
- A press on a menu that was drawn before the switch, and that still names a
  hidden chat or that workspace, is refused as a stale menu. It does not bind
  or create.

## Mute notifications

- One record on the Host: `mobile-access/notifications`, decoded and mutated by
  `mute.js`. Both halves read it: `mutedNow` gates the `turn/end` push and the
  prompt pushes, the page gates its own banner in `AnswerNotifier`.
- Menu rows are structured `ctx.contextMenus` contributions for the `session` and
  `workspace` targets (orders 350 and 250). The built-in session rows are data
  contributions too; do not move this to the legacy
  `sidebar.workspaces.session.menu.item` slot.
- `sessions` and `workspaces` are separate lists: unmuting a workspace must not
  unmute a chat muted on its own. `effective` in the payload is computed at read
  time from the registry's `sessionIds`, never stored.
- A broken record reads as "nothing is muted" (fail open) and is reported as
  `problem`; the card renders it, the delivery paths ignore it and speak.
- The chat row mark is the `sidebar.session.row.trailing` seat; it draws nothing
  for an audible chat.
- The Telegram mirror reads the same record (`readMuted` on the bot runtime): a
  muted chat or workspace is not mirrored and an unbound Session announces
  nothing. A prompt typed in Telegram is still answered — reply, not
  notification — and approval/question prompts keep their buttons there.
- `test/mute.mjs` covers the record; `test/gate.mjs` covers the route and the
  muted delivery; `test/client.mjs` covers the menu, marker, card and notifier;
  `test/client-mount.mjs` mounts the browser half against the shell services, so
  a slot name or service declaration that broke the mount fails there.
