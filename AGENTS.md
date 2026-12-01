# Agent notes — dsh-mobile-access

## Telegram `/workspace`

- Command is always published (after `/new` in the menu and in `/help` EN+RU).
- Lists only `workspaceRegistry.list()` in registry order via the same `readArchive` hook as the archive. No path input, no `create({ cwd })`, no registry writes.
- Pagination matches `/chats` (10 per page, `u:` pages, `w:` pick, `n:` page chip for `kind === 'workspaces'`).
- A successful pick calls `sessionController.create({ workspaceId })` without `sessionId`, then `bind`. Re-pick when the bound session is already in that workspace's `sessionIds` is "already here" with no `create`.
- Remembered `workspaceId` per Telegram chat lives in `mobile-access/telegram-chats` under `payload.workspaces` and is merged in `rememberChats` with `knownOf` / `readBindings`.
- `/new` uses the workspace that contains the bound session's id in `sessionIds`; the remembered id is only a fallback when there is no binding or the session is not listed.
- `session/workspace-attach-failed`: user message EN+RU, no `bind`, previous binding kept.
- If the registry is missing, the bot answers that the list is unavailable (RU: «недоступно»).
