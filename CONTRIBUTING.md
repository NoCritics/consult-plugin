# Contributing to consult

Thanks for considering a contribution. This is a small plugin with a small surface — bug reports, focused fixes, and well-scoped features are all welcome.

## Repository layout

See [File layout](#file-layout) below. `mcp/` is both the Claude Code MCP server and the Claude Desktop extension (`mcp/manifest.json`).

## Setup

`npm install` brings in the MCP SDK and esbuild. Only the tests and the vendor build use them: the plugin itself runs without `node_modules`.

```bash
cd mcp
npm install
node smoke-test.js        # initialise + tools/list + codex_login_status (no LLM cost)
node unit-test.js         # offline assertions on lib helpers (no LLM cost)
node delegate-test.js --list   # the delegate tests' parts; name one to run it
npm test                  # = node run-tests.js: unit, smoke and every delegate part, two lanes at a time
node run-tests.js unit door    # or only the named ones
```

The band, pane and health line (the function-hooks module in `hooks/`) have their own tests in `tests/`, run from the plugin's folder:

```bash
claude plugin test .
claude plugin validate .
```

To try them live, start Claude Code with `claude --plugin-dir <your clone>`: that copy overrides the installed consult for the session.

The `live-test.js`, `chat-test.js`, `chat-end-test.js`, `council-test.js` and `image-test.js` scripts call the real CLIs and spend tokens, so run them deliberately (codex and agy must be signed in). CI (`.github/workflows/test.yml`) runs `npm test`, `claude plugin validate .` and `claude plugin test .` on Linux, macOS and Windows for every push and pull request; the paid tests never run there.

## Design constraints (please read before editing)

The plugin runs on Windows + POSIX. Several patterns look unusual but are deliberate — don't "fix" them without understanding why:

- **`shell: true` on Windows in `mcp/lib/resolve-cmd.js`.** Required to launch `.cmd` shims. Node 18.20+ refuses to spawn `.cmd` directly without it (CVE-2024-27980). The DEP0190 suppression in `mcp/consult.js` is the consequence.
- **`mcp/lib/spawn-cli.js` `runCli` is the entry point for the one-shot CLI calls** (ask, chat, image, council, status). It owns EPIPE safety, the 8 MiB per-stream buffer cap, Windows tree-kill via `taskkill /T /F`, and PII scrubbing on error messages. New calls of that kind should go through it. Others spawn on their own: `codexLoginStart` (below), the delegate supervisor (the supervisor process itself and the workers), `delegate-git.js` (git), `delegate-fence.js` and `sandbox-probe.js` (the Codex sandbox), `opencode-models.js`, the process queries of the supervisor and `delegate-sweep.js`, `local-runners.js` (`reg`), `local-models.js` (`nvidia-smi`), `resolve-cmd.js` (`where`) and `auth-check.js`.
- **`mcp/lib/util.js` validators are mandatory** for any path that takes `model`, `session_id`, or `reasoning_effort`. They close the argv-injection surface created by `shell: true`.
- **`mcp/lib/util.js` `scrubPii`** wraps every error string that embeds raw CLI stdout/stderr before it crosses the MCP boundary. New error paths embedding raw output must do the same.
- **`codexLoginStart` is bespoke** (not via `runCli`) because the lifecycle is genuinely different — it resolves mid-stream when the verification URL appears and unrefs the child.
- **`hooks/scripts/auth-check.js` imports `mcp/lib/resolve-cmd.js` and `mcp/lib/settings.js`** rather than copying them. Keep those two modules -- and everything they import -- free of npm dependencies (no `@modelcontextprotocol/sdk`), so the hook stays fast and never depends on `node_modules`.
- **Arguments go through `shellSafeArgs`** (in `runCli`). Under `shell: true` Node joins argv with spaces unescaped: whitespace splits an arg, `''` vanishes (use `EMPTY_ARG`), and cmd.exe metacharacters are refused. Prompts always travel via stdin, never argv.
- **Codex `exec resume` does NOT accept `-s` or `--color`.** Adding them silently breaks chat-send. The colour setting is inherited from the original session; the sandbox is passed again as a `sandbox_mode` config override (`-c`).
- **Gemini uses `--prompt=` (empty attached form), not `-p ""`.** The latter collapses to a single empty token under cmd.exe `shell:true` on Windows.
- **The function-hooks module (`hooks/register.tsx`, `hooks/mod/`, `hooks/ui/`) runs with no Node and no DOM.** Files, processes, time and settings go through `$`. The engine refuses a module that passes `$` to anything but a function declared at the top of the same file or imported, that hooks `session.start` twice without a matcher, or that reads or writes `$.state` through an atom created in another file: each file declares the atoms it uses (`hooks/mod/state.ts` holds only their initial values).
- **The `tool.call` hook never changes what Claude receives, except on Cancel,** and its `.catch` passes the call on. Keep it that way: consult must behave as if the module were absent when the module fails.
- **Only `mcp/consult.js` imports the MCP SDK, and only from `mcp/vendor/mcp-sdk.js`.** A bare `@modelcontextprotocol/sdk` import works in a clone with `node_modules` and fails in every install.
- **`mcp/lib/defaults.json` is shared.** The server reads it through `defaults.js`; the module reads it with `$.fs`. Change a default there, not in `settings.js`.

## Making a change

1. **Keep changes focused**, and don't change a public MCP tool schema without a minor-version bump.
2. **Run `npm test`** (in `mcp/`) and, if you touched `hooks/`, `claude plugin test .` and `claude plugin validate .`. If you touched a provider, chat or council path, also run the matching paid test.
3. **Add a CHANGELOG entry** for the release, and bump the version in `.claude-plugin/plugin.json`, `mcp/package.json` AND `mcp/manifest.json` (the Desktop extension) -- a unit test fails if they differ -- then `npm install --package-lock-only`. If the tool list changed, update `tools` in `mcp/manifest.json` too (the smoke test checks it).
4. **Try it in Claude Code** with `claude --plugin-dir <your clone>`. An installed copy of consult does not change when you edit a clone: Claude Code runs the copy it made at install time. For Claude Desktop, reinstall the extension (GUIDE.md, *Claude Desktop*).

## Updating the bundled SDK

The server's only npm dependency, `@modelcontextprotocol/sdk`, is bundled into `mcp/vendor/mcp-sdk.js` so an install needs no `node_modules`. After changing the SDK version in `mcp/package.json`:

```bash
cd mcp
npm install
npm run build:vendor      # rewrites vendor/mcp-sdk.js and vendor/THIRD_PARTY_LICENSES.md
npm test                  # fails if the bundle wasn't rebuilt from the locked SDK
```

Commit the two files in `vendor/` with the change. Don't edit them by hand.

## Reporting bugs

Include:
- Plugin version (`.claude-plugin/plugin.json`)
- Node version (`node --version`)
- OS + shell
- The MCP tool you called and the arguments
- The full error message (`scrubPii` already redacts secrets — the message is safe to paste)
- A minimal repro if you can

## Code style

- ESM modules, Node ≥ 20.
- No build step for consult's own code: the source is what runs. The one generated file is `mcp/vendor/mcp-sdk.js` (see *Updating the bundled SDK*).
- Comments explain WHY, not WHAT. Don't add a comment if the code already reads cleanly.
- Don't add lint configs / prettier / TypeScript. The plugin is small enough that house style is enforced by reviewers, not tooling.

## Tests

| Command | Run from | Cost | Needs |
|---|---|---|---|
| `claude plugin test .` | the plugin folder | free | the band, pane and health line (`tests/`) |
| `claude plugin validate .` | the plugin folder | free | |
| `npm test` | `mcp/` | free | nothing: `run-tests.js` runs unit, smoke and the delegate tests' parts (fake workers, a temporary git repository) in two lanes |
| `npm run test:local` | `mcp/` | free | a local runner with a model; skips without one, and on llama-swap uses `fast` only |
| `npm run test:live` | `mcp/` | ~2 LLM calls | codex and agy signed in |
| `npm run test:chat` | `mcp/` | ~4 LLM calls | codex and agy signed in |
| `npm run test:chat-end` | `mcp/` | ~2 LLM calls | codex and agy signed in |
| `npm run test:council` | `mcp/` | ~6 LLM calls | codex, agy and claude |
| `npm run test:image` | `mcp/` | 1 image, ~1–2 min | agy signed in |

CI (`.github/workflows/test.yml`) runs the free ones on Linux, macOS and Windows for every push and pull request.

`CONSULT_NO_USER_ENV=1` is for tests only: it stops consult reading a key from the Windows user environment, to simulate a missing key. It never makes consult send a key.

## File layout

```
consult/
  .claude-plugin/plugin.json
  commands/                   # slash commands
  examples/consult.local.md   # every setting, commented out
  hooks/
    hooks.json                # the SessionStart check and the band's module
    scripts/auth-check.js     # SessionStart check
    scripts/health.js         # the status line's checks
    scripts/setlocal.js       # the Local models tab's door to local_setup
    scripts/delegate.js       # the Delegated tab's door to the delegate code
    register.tsx              # the band, pane and health line: wiring
    mod/                      # call tracking, settings, history, health, results; delegate.ts wakes Claude
    ui/                       # band.tsx, pane.tsx, local-tab.tsx, delegated-tab.tsx
  types/index.d.ts            # the module's $.state contract
  tests/                      # claude plugin test: the module's tests
  skills/second-opinion/      # SKILL.md + references/file-handling.md
  mcp/                        # the MCP server; also the Claude Desktop extension
    manifest.json             # Claude Desktop extension manifest (MCPB)
    consult.js                # tool registry + request dispatch
    lib/
      codex.js  agy.js  gemini.js  claude.js  local.js   # one wrapper per provider
      defaults.js             # reads defaults.json
      council.js              # generate -> anonymize -> judge -> Borda
      local-runners.js        # runner types, keys, detection, nicknames, setup writes
      local-models.js         # Ollama's inventory: facts, nickname proposals, quant swaps
      local-setup.js          # local_setup and local_unload, shared with the pane
      local-speeds.js         # decode speeds measured on this machine's calls
      delegate.js             # the eight delegate tools
      delegate-route.js       # worker words, aliases and the default table
      delegate-store.js       # task folders, state files, the index, per-project settings
      delegate-workers.js     # codex, agy, opencode and pi command lines and output parsers
      opencode-models.js      # finds opencode and which of its models are free
      delegate-fence.js       # temp folders, the Codex sandbox self-test and its cache, pi's launcher
      sandbox-probe.js        # runs inside the sandbox to check what it refuses
      pi-fence.js             # the pi extension that refuses edits outside the work folder
      delegate-supervisor.js  # runs one task: time limit, watchdog, stop on close, leftovers
      delegate-git.js         # copies (worktrees), file-by-file merge, held files, git setup
      delegate-limits.js      # usage limits: Codex, agy, local, and opencode per model
      delegate-local.js       # local queue and slots
      delegate-sweep.js       # heartbeat and clean-up of dead tasks
      pi-provider.js          # the pi extension that points a local task at your runner
      image.js                # image validation and PNG downscaling
      codex-image.js          # GPT images through the Codex CLI
      long-answer.js          # saves a very long answer to a file
      spawn-cli.js            # subprocess runner: timeouts, buffer cap, tree-kill
      resolve-cmd.js          # CLI lookup: PATH, .cmd shims, install locations
      settings.js             # consult.local.md loader
      defaults.json           # time-limit defaults shared with the band
      util.js                 # validators, PII scrubbing, INCOMPLETE errors
      json-file.js            # task-id format, sync sleep, JSON written by rename
    vendor/                   # the MCP SDK, bundled (npm run build:vendor), and its licenses
    build-vendor.js           # builds vendor/ from node_modules
    delegate-run.js           # entry of a task's detached supervisor
    run-tests.js              # npm test: unit, smoke and the delegate parts
    *-test.js, test-helpers.js
```

## Ideas

Not scheduled.

- A response-schema argument (agy has `--json-schema`, codex `--output-schema`).
- Grounded search with citations.
- JPEG and WebP downscaling for local models (needs an image library).
- Images in chats; local chats.
- Answers side by side without judging; a one-line reason per council judge.
- Progress notifications for long calls.
- Background tasks in Claude Desktop.

## License

By contributing, you agree that your contributions will be licensed under the MIT License (see [LICENSE](./LICENSE)).
