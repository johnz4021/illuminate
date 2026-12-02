# Installing illuminate

Written for a coding agent installing illuminate for someone; people can follow it too. If you're the agent: you're
either Claude Code or Codex, so follow that part. Install nothing other than illuminate without asking the person
first. These commands download from GitHub and npm: if your sandbox blocks the network, ask the person to approve it,
or give them the commands to run themselves.

There's no API key to set up: illuminate uses the agent's own session and sign-in.

## Claude Code

1. Check `claude --version` is 2.1.275 or later and `node --version` is 20.19 or later. If Claude Code is older, tell
   the person to run `claude update` themselves, and stop. If Node is missing or older, tell them, and offer to
   install it with what their machine already uses (nvm, fnm, volta, asdf or Homebrew); do it only if they say yes.
2. Run `claude plugin install illuminate --marketplace johnz4021/illuminate`. If it fails because the git clone timed
   out, run it once more with `CLAUDE_CODE_PLUGIN_GIT_TIMEOUT_MS=300000` set.
   (Inside Claude Code, the same is `/plugin marketplace add johnz4021/illuminate`, then
   `/plugin install illuminate@illuminate`.)
3. Run `claude plugin list` and check illuminate is there and enabled.
4. Tell them to restart Claude Code, then call illuminate with `/illuminate` and a question about the repo they're in
   (suggest one, such as `/illuminate what happens when a user signs up?`; `/illuminate` on its own suggests some).
   A map opens in their browser after about a minute.
5. Mention that Claude Code can keep illuminate up to date by itself: `/plugin`, then **Marketplaces**,
   **illuminate**, **Enable auto-update**.

## Codex

1. Check `node --version` is 20.19 or later. If Node is missing or older, tell the person, and offer to install it
   with what their machine already uses (nvm, fnm, volta, asdf or Homebrew); do it only if they say yes.
2. Run `codex plugin marketplace add johnz4021/illuminate`, then `codex plugin add illuminate@illuminate`. If
   `codex plugin` isn't a command, tell them, and suggest updating Codex.
3. Run `codex plugin list` and check illuminate@illuminate shows "installed, enabled".
4. Run `codex --version`. If it's older than 0.149.0, tell them asking on the map needs Codex 0.149.0 or later, and
   that until they update Codex they'll ask about a map in the Codex chat rather than on the map itself.
5. Tell them to restart Codex, then call illuminate and ask a question about the repo they're in (suggest one, such as
   "What happens when a user signs up?"): in the Codex app, type `@` and choose illuminate; in the Codex CLI, type
   `$illuminate` (or pick it from `/skills`). A map opens in their browser after about a minute.

## If it doesn't work

### In Claude Code

- **"Git clone timed out" while installing:** Claude Code downloads the plugin from GitHub, and a slow connection can
  time out. Run the command again, or give it longer: `CLAUDE_CODE_PLUGIN_GIT_TIMEOUT_MS=300000 claude plugin install
  illuminate --marketplace johnz4021/illuminate`.
- **Claude doesn't make a map after the restart:** run `/mcp` in Claude Code. It shows whether the illuminate server
  started, and its error if it didn't. The usual cause is Node: ask for a map anyway, and Claude checks Node, offers to
  install or update it, and tells you what to restart.
- **`/mcp` says illuminate "failed" or "Connection closed", but Node and Claude Code are new enough:** the first time
  Claude Code starts illuminate, `npx` has to download it, and on a slow connection that can take longer than Claude
  Code waits. Download it once yourself in a terminal (it starts, then exits straight away):

  ```
  npx -y @johnz4021/illuminate@0.5.20 channel </dev/null
  ```

  Then, in Claude Code, run `/mcp`, choose **plugin:illuminate:illuminate** and **Reconnect** (or restart Claude Code).
  It starts quickly from then on. If that command prints an error from a file inside an `_npx` folder (a missing
  `@oxc-parser/binding-…`, or a file that "extends beyond end of file"), the first download was cut off when Claude
  Code stopped waiting, and `npx` kept the half-written copy: delete the `_npx/<id>` folder named in the error and
  run the command again. Any other error is the real problem: please
  [open an issue](https://github.com/johnz4021/illuminate/issues) with it. Since 0.5.18 the first download is about
  3 MB (0.5.10 to 0.5.17 fetched over 100 packages, about 50 MB; earlier versions about 170 MB), so this should be
  rare; update as the README says.

### In Codex

- **The map says to ask in the Codex chat:** asking on the map needs Codex 0.149.0 or later (check with
  `codex --version`), and a chat that opened or made the map. The map says which is missing. Until then, ask about
  the map in the Codex chat; Codex posts the checked reply there.
- **A question on the map keeps waiting:** say "carry on with illuminate" in the Codex chat that opened the map.
