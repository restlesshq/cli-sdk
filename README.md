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

### Error handling for coding agents

Add `"agentErrors": true` to the `restless` block and, when a command fails and a coding agent ran it, the error ends with pointers to your docs and to `feedback`:

```
 ›   Error: Request failed with 422: name is required
 ›   Try this:
 ›     * What this API's errors mean: https://pets.restlessdocs.com
 ›     * Report an unclear error: petcli feedback -m "<what was unclear>"
```

It goes to stderr, so stdout and exit codes are untouched, and it's skipped for `--json` runs. People and CI jobs never see it. To see it yourself, run a failing command with `AI_AGENT=test` set, which is how agents that aren't otherwise recognized identify themselves.

When the command failed on an API call and your API runs a Restless server SDK, the error response already carries a `debug` object and Restless headers. The plugin reads them and gives the agent the next-steps hint you (or Restless) wrote for that error, the request's own page of accepted parameters, and a `feedback` command with the request id filled in:

```
    Error: Request failed with 422: name is required
› Next steps from the API: Send a name between 1 and 64 characters in the JSON body.
› Accepted parameters and next steps for this request: https://pets.restlessdocs.com/p/7f3c2a1e-.../post-pets.md
› Report an unclear error: petcli feedback --request-id PET-7f3c2a1e-... -m "<what was unclear>"
```

These lines are printed after oclif's error instead of under "Try this:", because oclif wraps suggestions at 74 columns and would split the link. Nothing is sent anywhere to produce them, and no Restless key is involved: everything comes from the response your API already returned.

The plugin finds the response on the error the command threw. Errors from axios, got and ky carry it as `error.response`, so they work as is. If your HTTP layer throws its own errors, attach the response where you throw:

```js
import { attachApiResponse } from '@restlessai/cli-sdk';

const res = await fetch(url, init);
if (!res.ok) {
  const body = await res.text();
  throw attachApiResponse(new Error(`Request failed with ${res.status}`), { headers: res.headers, body });
}
```

Wrapping that error in another one is fine: the plugin follows `cause`.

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

### Error handling for coding agents

The same suggestions the oclif plugin adds are available to any CLI. Call `agentErrorSuggestions` where your CLI handles a failed command, after printing the error, and print what it returns to stderr:

```js
import { agentErrorSuggestions } from '@restlessai/cli-sdk';

try {
  await run(argv);
} catch (err) {
  console.error(`Error: ${err.message}`);
  if (!jsonMode) {
    const lines = await agentErrorSuggestions({ project: 'your-project-slug', bin: 'petcli', feedbackCommand: true, error: err });
    for (const line of lines) console.error(line);
  }
  process.exitCode = 1;
}
```

It returns an empty array unless a coding agent ran the command, so it's safe to call on every failure, and it never throws. Leave it out of `--json` output, and keep it off stdout. Run a failing command with `AI_AGENT=test` set to see the lines.

| option | |
| --- | --- |
| `project` or `docsUrl` | As for `submitFeedback`. Used to point at your docs. |
| `bin` | How your CLI is invoked, e.g. `petcli`, so the suggested command can be run as printed. |
| `feedbackCommand` | `true` if your CLI has the `feedback` command, to suggest it. |
| `error` | The error the command failed with. When it carries the failed API response (see the oclif section above), the lines carry what your API's Restless SDK added to it. |
| `response` | `{ headers, body }` of the failed API response, if you have it directly instead. `body` can be parsed JSON or text. |

## What is sent

Error handling for agents sends nothing: it only reads the failed response your CLI already has.

For `feedback`, only what the user typed (`message`, and `context`, `email` and request ids when given), plus a `User-Agent` naming your CLI, its version and this package. Nothing is read from the user's machine or environment. Your project's docs don't need to be public for notes to be accepted. Notes are rate limited per IP address.

## Environment

| variable | |
| --- | --- |
| `RESTLESS_FEEDBACK_URL` | Send notes to this exact URL instead. For local testing. |

## Requirements

Node 22.19.0+. ESM only; from CommonJS, use `await import('@restlessai/cli-sdk')`. As an oclif plugin, `@oclif/core` 5 or later.
