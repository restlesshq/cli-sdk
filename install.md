# Adding a `feedback` command with @restlessai/cli-sdk

These are instructions for a coding agent wiring a `feedback` command into a Node CLI that does not use oclif (a hand-rolled dispatcher, Commander, yargs, citty, cac, or anything else). For an oclif CLI, don't write a command: register this same package as an oclif plugin instead, as its README describes, and stop here.

The command lets the CLI's users, and the agents driving it, send a short note to the API's maintainers. It must feel like every other command in this CLI.

## 1. Find out before changing anything

- **The Restless project slug.** The person asking you to do this should have given it to you. If they didn't, ask. Don't guess one, and don't read it from `.env*` files.
- **How commands are registered.** Find where the CLI maps a command name to its handler, how flags are parsed, how help text is generated, and how other commands print output and set exit codes. Copy those patterns.
- **The module system.** This package is ESM only. In an ESM CLI, use a static `import`. In a CommonJS CLI, load it with `await import('@restlessai/cli-sdk')` inside the handler. Don't convert the CLI to ESM for this.
- **The Node version floor.** The package needs Node 22.19.0 or later. If the CLI supports older versions, tell the person rather than raising the floor yourself.

Never read `.env*` files or anything in `node_modules/` other than this file.

## 2. Install

Use the CLI's own package manager, as a runtime dependency:

```sh
npm install @restlessai/cli-sdk
```

## 3. Add the command

Call `submitFeedback` once. It resolves the endpoint, validates the input, sends the note, and returns a line to print. It never throws.

```js
import { submitFeedback } from '@restlessai/cli-sdk';

const result = await submitFeedback({
  project: 'your-project-slug',   // the slug from step 1, as a constant in the CLI's source
  client: `${name}/${version}`,   // this CLI's own name and version, e.g. read from its package.json
  message,                        // required
  context,                        // optional: what the user was doing
  email,                          // optional: a reply address
  requestIds,                     // optional: string[] of x-request-id values
});

if (result.ok) {
  print(result.line);             // however this CLI prints to stdout
} else {
  printError(result.line);        // however this CLI prints errors
  exit(1);
}
```

Set `client` to this CLI's name and version. The dashboard uses it to label each note. If the docs are served from a custom domain or a subpath, `docsUrl: 'https://docs.example.com'` can be passed instead of `project`.

### Flags

Use this CLI's own flag style, with these names:

| flag | meaning |
| --- | --- |
| `--message`, `-m` | The note. The value `-` means read it from stdin. |
| `--context` | What the user was doing: the command, the endpoint. |
| `--email` | A reply address. Optional. |
| `--request-id` | The `x-request-id` of a call the note is about. Repeatable, collected into `requestIds`. |

If the CLI has a global `--json` convention, honor it: print `{ "ok": result.ok, "message": result.line }`.

### Prompting

When `--message` is missing:

- **Interactive terminal** (`process.stdin.isTTY` is true and `--json` is off): ask "What should this API's maintainers know?" on stderr, then optionally ask for an email. Use whatever prompt library the CLI already has, or `node:readline/promises`.
- **Anything else**: exit with code 2 and an error saying to pass `--message`. Never prompt when stdin isn't a TTY, because a script or an agent would hang waiting for an answer.

### Exit codes

`0` when `result.ok` is true, `1` when the server refused or was unreachable, `2` for usage errors (no message off a TTY, a bad flag).

## 4. Make it discoverable

- Add `feedback` to the CLI's help listing with a one-line summary: "Tell this API's maintainers what confused you."
- If the CLI has a README with a command list, add the command there with one example.
- If the person asks for errors to point agents at the docs and at `feedback`, see section 5.

## 5. Agent error handling (only if the person asks)

`agentErrorSuggestions` returns a few lines that point a coding agent at what to do next after a command fails. When the failure came from an API call and the API runs a Restless server SDK, the lines carry the API's next-steps hint for that error, a link to the request's accepted parameters, and the request id. Otherwise they point at the API's docs and at the `feedback` command. It returns an empty array when no agent ran the command, never throws, and sends nothing.

Find the one place the CLI handles a failed command (a top-level `catch`, an error handler the CLI framework calls, or wherever it prints `Error:` and sets the exit code). After the CLI prints its own error there, add:

```js
import { agentErrorSuggestions } from '@restlessai/cli-sdk';

const lines = await agentErrorSuggestions({
  project: 'your-project-slug',   // the same slug as the feedback command
  bin: 'petcli',                  // how this CLI is invoked
  feedbackCommand: true,          // this CLI has the feedback command
  error: err,                     // the error the command failed with
});
for (const line of lines) printError(line);   // however this CLI writes to stderr
```

- Write the lines to stderr, never stdout, and print them after the CLI's own error, not before.
- Skip it when the CLI is producing `--json` output.
- Don't change the exit code.
- Don't call it from the `feedback` command's own failures.

Then find where the CLI makes its HTTP calls and turns a failed response into an error:

- If it uses axios, got or ky and lets their errors through (or wraps them with `cause`), there's nothing to do: the response is found on `error.response`.
- Otherwise, wrap the error it throws with `attachApiResponse(error, { headers, body })`, passing the response headers and the body text or parsed JSON. Read the body the way the CLI already does; don't read it twice.

To check it, run a command that fails and confirm the lines follow the error on stderr and nothing was added to stdout. You're a coding agent, so you should see them; if you don't, set `AI_AGENT=test` and try again, since not every agent is recognized.

## 6. Don't

- Don't send anything the user didn't type. No environment variables, file contents, command history or machine identifiers.
- Don't intercept HTTP calls, patch `fetch`, or capture request ids anywhere but the failed command's own error.
- Don't add a write key or any secret. This endpoint needs only the project slug.

## 7. Check your work

- Set `RESTLESS_FEEDBACK_URL` to a local catcher (for example, a tiny `node:http` server that prints the body and returns 201) and run the command with `--message`. Confirm the body and that the `User-Agent` starts with this CLI's `name/version`.
- Run it with no `--message` and stdin piped (`echo | <bin> feedback`), and confirm it exits 2 without hanging.
- Run the CLI's existing tests and add one for the new command, following how other commands are tested.

Finish by telling the person which files you changed, and the command to try: `<bin> feedback -m "testing the feedback command"`.
