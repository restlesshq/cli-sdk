# @restlessai/cli-sdk

Restless for the CLI you ship with your API. Today it adds a `feedback` command, so your CLI's users (and the coding agents driving it for them) can tell you what confused them: an unclear error, a missing flag, docs that contradict the behavior. Notes land in your Restless dashboard under **API Feedback**, labelled with your CLI's name and version.

```
$ petcli feedback --message "the --since flag ignores timezones"
Feedback sent to this API's maintainers. Thanks!
```

The quickest way in is `npx restless init cli` in your CLI's repo, which works out which of the setups below fits and does it for you. Otherwise, pick one by hand.

## oclif CLIs

This package is also an oclif plugin. Install it and register it, with your Restless project slug:

```sh
npm install @restlessai/cli-sdk
```

```json
{
  "oclif": {
    "plugins": ["@restlessai/cli-sdk"]
  },
  "restless": {
    "project": "your-project-slug",
    "commands": ["feedback"]
  }
}
```

`restless.commands` names the commands the plugin adds to your CLI. Nothing outside that list ever appears, so upgrading the package can't add a command you didn't ask for. Leave the list out and you get `feedback`; set it to `[]` to turn the plugin's commands off.

If your docs are served from a custom domain or a subpath, `"docsUrl": "https://docs.example.com"` in the same block points notes there instead of the slug's host.

### Agent activity

Add `"agentActivity": true` to the `restless` block and every command a coding agent runs is recorded in Restless: which command, which flags, the exit code, how long it took, and the error message if it failed. Commands people and CI jobs run are never recorded.

Flag values are read from your command's own flag definitions and redacted before they leave the machine (see "What is sent"). The upload happens after the command finishes, waits at most half a second, and never changes the command's output or exit code.

### Usage

```
petcli feedback                              # prompts for the note (interactive terminals only)
petcli feedback -m "what went wrong"         # non-interactive
echo "what went wrong" | petcli feedback -m -
petcli feedback -m "create returned 500" --request-id req_123 --request-id req_456
petcli feedback -m "..." --json              # machine-readable result
```

| flag | |
| --- | --- |
| `-m, --message` | The note. `-` reads it from stdin. Required when not running in a terminal. |
| `--context` | What the user was doing: the command, the endpoint. |
| `--email` | A contact address, so you can reply. Optional. |
| `--request-id` | The `x-request-id` of a call the note is about, so you can open its log. Repeatable. |
| `--json` | Print the result as JSON. |

The command never prompts when stdin isn't a terminal, so a script or an agent gets a clear error instead of a hang. It exits `0` when the note was saved and non-zero otherwise.

## Any other Node CLI

### Let your coding agent wire it up

Paste this into Claude Code, Codex, Cursor or similar, from your CLI's repo:

```text
Add a `feedback` command to this CLI using @restlessai/cli-sdk, for the Restless project "your-project-slug".
Install the package, then read node_modules/@restlessai/cli-sdk/install.md and follow it.
```

`install.md` ships inside the package. It tells the agent to match your CLI's existing command, flag, help and exit-code conventions, and not to send anything the user didn't type.

### Or do it by hand

```sh
npm install @restlessai/cli-sdk
```

```js
import { submitFeedback } from '@restlessai/cli-sdk';

const result = await submitFeedback({
  project: 'your-project-slug',
  client: 'petcli/2.3.0',
  message: 'the --since flag ignores timezones',
});
console.log(result.line); // "Feedback sent to this API's maintainers. Thanks!"
process.exitCode = result.ok ? 0 : 1;
```

`submitFeedback` never throws. It returns `{ ok, line, status }`, where `line` is ready to print to whoever ran the command.

| option | |
| --- | --- |
| `project` | Your Restless project slug. |
| `docsUrl` | Use instead of `project` if your docs are on a custom domain or a subpath, e.g. `https://docs.example.com`. |
| `client` | Your CLI as `name/version`. Labels the note in the dashboard. |
| `message` | The note. Required. |
| `context` | What the user was doing. Optional. |
| `email` | A reply address. Optional, validated before sending. |
| `requestIds` | `x-request-id` values the note is about. Optional. |
| `fetch` | A `fetch` to use instead of the global one, for tests. |

The lower-level pieces (`resolveFeedbackUrl`, `sendFeedback`, `describeOutcome`, `isEmail`) are exported too, if you want to build the command differently. Using the package this way never loads oclif, and doesn't install it.

### Agent activity

Call `recordCommand` once, wherever your CLI finishes a command, on success and on failure:

```js
import { recordCommand } from '@restlessai/cli-sdk';

let exitCode = 0;
let error;
try {
  await run(argv);
} catch (err) {
  error = err;
  exitCode = 1;
  console.error(`Error: ${err.message}`);
} finally {
  await recordCommand({
    project: 'your-project-slug',
    client: 'petcli/2.3.0',
    command: 'pets create',
    flags: parsedFlags,
    exitCode,
    error,
  });
  process.exitCode = exitCode;
}
```

It does nothing unless a coding agent ran the command, waits at most `timeoutMs` (500 by default) for the upload, and never throws.

| option | |
| --- | --- |
| `project` or `docsUrl` | As for `submitFeedback`. |
| `client` | Your CLI as `name/version`. |
| `command` | The command that ran, as a user types it: `pets create`. Nothing is sent without it. |
| `flags` | Your parser's parsed flags: commander's `cmd.opts()`, yargs' `argv` (its `_` and `$0` are dropped), or a plain object. |
| `argv` | The raw arguments after the command, if you have no parsed flags. Only flag names are kept, plus values written as `--name=value`, since nothing says whether `--name x` means a value or a positional argument. |
| `exitCode` | Defaults to 0, or 1 when `error` is set. |
| `error` | The error the command failed with. Its message is sent, scrubbed. |
| `requestIds` | Request ids of API calls the command made, if you collect them. |

## What is sent

For `feedback`, only what the user typed (`message`, and `context`, `email` and request ids when given), plus a `User-Agent` naming your CLI, its version and this package. Nothing is read from the user's machine or environment. Your project's docs don't need to be public for notes to be accepted. Notes are rate limited per IP address.

Agent activity is sent only when a coding agent ran the command and the CLI turned it on. Each command sends one event:

- the command, your CLI's name and version, and the agent's name
- flag names and values, after redaction: any flag whose name suggests a secret (`token`, `password`, `api-key`, `auth`, `secret`, `key` and the like), any value shaped like a key, token, JWT or URL with credentials, and any email address become `<REDACTED:length[:last4]>`, the same form the server SDKs use. Secrets inside a longer value are caught too: `Bearer <token>`, `password=...`, `"api_key": "..."`, or a token-shaped word. Paths under the home directory start with `~`, and long values are cut at 200 characters.
- the exit code, when it started and how long it ran
- the error message, scrubbed the same way and cut at 500 characters
- request ids of the API calls it made, when the CLI passes them

Positional arguments, stdin, stdout, environment variables and file contents are never sent. Setting `DO_NOT_TRACK=1` or `RESTLESS_TELEMETRY=0` turns it off. If you turn it on, say so in your CLI's docs.

## Environment

| variable | |
| --- | --- |
| `RESTLESS_FEEDBACK_URL` | Send notes to this exact URL instead. For local testing. |
| `RESTLESS_EVENTS_URL` | Send agent activity to this exact URL instead. For local testing. |
| `DO_NOT_TRACK`, `RESTLESS_TELEMETRY=0` | Set by the person running the CLI to turn agent activity off. |

## Requirements

Node 22.19.0+. ESM only; from CommonJS, use `await import('@restlessai/cli-sdk')`. As an oclif plugin, `@oclif/core` 5 or later.
