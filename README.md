# MCP connector

Bring MCP servers into DeepSeek Harness so the agent can use their tools. It connects to local commands, remote endpoints, and OAuth-protected services, and it lets you decide, tool by tool, what the agent may do.

中文: [README.zh.md](README.zh.md)

## Before you start

- DeepSeek Harness (dsh) installed.
- For a local server, the command it needs (for example `npx`) is available.

## Preview and compatibility

The `0.3.0-rc.2` candidate is a preview; after publication it is selected with `@next`. Ordinary MCP connections do not require a capability profile. The optional trusted lifecycle profile requires host admission version 1; stock dsh 0.2.2-rc.5 does not provide it and declares Node >=24.9.0. Node 22 checks cover selected modules only, not full dsh support. See [preview migration and rollback](docs/PREVIEW.md) and [host contract](docs/HOST-CONTRACT-v1.md). A configured profile is not certification.

## Install

1. Open **Settings → Plugins**.
2. Choose **Add plugin** and enter `@nilzx/dsh-mcp-connector@0.3.0-rc.2`.
3. Settings gains an **MCP connector** page.

> You can also run `dsh plugin add @nilzx/dsh-mcp-connector@0.3.0-rc.2` in a terminal. If the page does not appear, reload the browser tab or restart the Harness.

## Configuration files and workspaces

The settings panel saves global servers in `~/.agents/mcp.json` under `mcpServers`. Other top-level keys are preserved; connector-wide options are stored under `dshMcpConnector`. When the file does not exist, the old profile configuration remains in use; the first panel save writes it to the new file. The old profile configuration is not deleted, and the JSON file takes precedence whenever it exists.

Add project-specific servers in the workspace root's `.mcp.json`:

```json
{
  "mcpServers": {
    "example": { "command": "npx", "args": ["-y", "example-mcp-server"], "env": { "TOKEN": "${TOKEN}" } }
  }
}
```

The common `type` values `stdio`, `http`, `streamable-http`, and `sse` are supported, as are the connector's `transport` and other server options. `${TOKEN}` means `${env:TOKEN}`; credentials still use `${credential:NAME}`. Project commands default to the workspace root, and relative `cwd` is resolved from that root. Workspace files are read-only in the panel, which edits only global settings. File creation, modification, replacement, and deletion automatically update the tool list; polling provides a fallback when file watching is unavailable. An invalid workspace file retains its last valid configuration. Registered workspaces, the process directory, and projects of active sessions are discovered; project ownership follows the original session directory, not a later working-directory change. Tool names use the configured server name, for example `mcp__davinci-resolve__lut`. Project tools are visible only to sessions in that project; a project server shadows a same-named global server for that project only. A disabled or unavailable project server still shadows its global counterpart, rather than silently falling back. Names exceeding the host's length limit or containing unsupported characters may still require normalization and a hash. The connector no longer registers `mcp_connector_*` tools; use the settings panel for server status and authorization.

Upgrading does not rewrite hashed tool names in old sessions; permission rules matching those old full names need updating. Workspace OAuth credentials are isolated by project and may require signing in again after upgrade. The settings panel currently displays and manages only global servers; workspace servers are configured in files and OAuth authorization requires opening a browser automatically.

**Security:** `.mcp.json` can start local commands. Servers in every discovered workspace may start, not just the currently displayed one; enable this plugin only for trusted projects. Configuration changes rebuild connections and can interrupt in-flight MCP calls.

## Shared AGENTS.md

In addition to the `$DSH_HOME/AGENTS.md` and workspace instructions loaded by DSH itself, this plugin checks `~/.agents/AGENTS.md` at each session model step (or `AGENTS.md` under `DSH_AGENTS_HOME` when set). A nonempty file is injected as user-level context, not an override of system, developer, or direct user instructions; more specific workspace guidance takes precedence. DSH's existing instruction discovery is unchanged.

The same content is not repeated in the visible session history. Edits and removal generate an update or removal notice at the next model step; already recorded history is not physically erased. Files are read as UTF-8, bounded to 64 KiB with a truncation notice; read errors retain the previous context and log a warning. Loading never modifies the file.

Choose **AGENTS.md** on the same settings page to view and edit `$DSH_HOME/AGENTS.md` and `$DSH_AGENTS_HOME/AGENTS.md` (defaulting to `~/.dsh/AGENTS.md` and `~/.agents/AGENTS.md`). Save is explicit and can create a missing file. Saving blank text keeps an empty file: to delete, first save or discard the draft, then choose **Delete file** and confirm. Deleting a symbolic link removes only the link, not its target. Save and delete check file versions and path identity; deletion runs through the host sandbox and fails closed when a sandboxed shell is unavailable or access is denied. The editor accepts UTF-8 text up to 256 KiB. Shared instructions update at the next model step; DSH instructions follow DSH's own discovery and refresh rules, and existing session history is not rewritten.

## Skills management

Open **Skills** on the same **MCP & Skills** settings page to list directory-bundle `SKILL.md` and flat `.md` skills in `~/.dsh/skills` and `~/.agents/skills`. Default roots honor `DSH_HOME` and `DSH_AGENTS_HOME`. Same-name files are shown separately; DSH resolves the effective skill by its normal source precedence. Project, bundled and custom roots are not included in this user-directory view.

The switch writes `disable-model-invocation` in the skill file, hiding it from the model without changing `user-invocable`; a disabled skill may therefore still be manually invoked. The DSH filesystem provider updates its catalog after detecting the edit, but previously loaded session history is not erased. Ambiguous or unsupported frontmatter is read-only and must be edited manually. A symlinked entry updates its target file. The DSH filesystem skill provider must be active for file changes to affect available skills.

## Add a server

Open **Settings → MCP connector** and choose **Add server**:

1. Give it a name such as `github`. The name appears in every tool name, so keep it stable.
2. Choose how to connect:
   - **Local process**: the command and, under **More connection settings**, its arguments (one per line) and environment.
   - **Remote endpoint**: the server URL, for example `https://mcp.example.com/mcp`.
3. If the server needs a key, add it under **More connection settings** (environment or headers), or store it as a credential and reference it as `${credential:NAME}`.
4. Press **Enter** or leave the field: the configuration saves and reconnects. The card turns **Connected** and lists the tools it found.

The agent now sees tools named `mcp__github__<tool>`. Ask it to "use the github tools to list open issues".

## Inside a server card

Expanding a server shows three sub-tabs:

- **Connection** (opens first) — name, connection, sign-in, and the optional connection settings.
- **Permissions** — the default permission and one row per discovered tool.
- **Other** — where the server applies, and whether temporary agents may use it.

## Sign in to an OAuth server

Many remote MCP servers (Linear, Notion, and similar services) use OAuth:

1. In **Connection**, set **Sign-in** to **OAuth**. Optional fields such as scopes, client ID, and callback port sit under **OAuth options** and can usually stay empty.
2. The card shows **Needs sign-in** and opens the authorization page in your browser.
3. Approve, and the card turns **Connected**.

The sign-in is stored on this machine, so a restart does not ask again. Use **Forget sign-in** to switch accounts. If no browser opens, use the **Open the sign-in page** link on the card.

## Decide what each tool may do

Open a server's **Permissions** sub-tab. Every connected server lists its tools; choose one of:

| Permission | Effect |
|---|---|
| **Default** | Follows the server's own default. |
| **Allow** | Runs immediately. |
| **Ask** | Pauses for your approval on every call. |
| **Block** | Refused without running. |
| **Hide** | Not offered to the agent at all. |

The first row sets the default for everything not listed. **Pattern rules** (for example `delete_*`) cover tools the server has not listed yet; they run in order and the first match wins.

These rules govern the agent's calls, not the server.

## Choose where a server applies

Open a server's **Other** sub-tab:

- **Everywhere (global)** — the default; the tools are available in every session.
- **Only in selected workspaces** — the tools appear only in sessions that run in one of the directories you pick.

This is useful for project-specific servers: keep a work server out of personal sessions, or connect two accounts of the same service to different projects.

**Temporary agents** lives here too. Set it to **Block access** for servers that belong only to the primary conversation — for example a personal memory service. Subagents then cannot see or call that server, while a fork of the primary conversation stays eligible.

For YAML-only options such as context refresh, trusted session metadata, and initialization workflows, see [Advanced configuration](docs/ADVANCED.md). Those are unreleased and not exposed in the panel.

## When changes are saved

- Checkboxes and menus save as soon as you change them.
- Text fields save when you press **Enter** or leave the field, so a half-typed URL is never submitted.
- Deleting a server, a rule, or a row saves immediately.
- Adding an empty server, rule, or row is not saved until you fill it in.

The header shows whether the configuration is saved, being saved, has unsaved changes, or is incomplete. An incomplete configuration is never written.

## Connection states

| State | Meaning |
|---|---|
| Connected | Tools are available. |
| Connecting / Reconnecting | An attempt is in flight. |
| Needs sign-in | Waiting for you to finish in the browser. |
| Failed | Retries were exhausted; fix the cause and choose **Reconnect**. |
| Disabled | Configuration kept, connection off. |

## Troubleshooting

**It will not connect.** Expand the card and read the last error. For a local server the usual cause is a wrong command or a missing dependency; for a remote endpoint it is a wrong URL, a network problem, or a sign-in requirement. Fix it and choose **Reconnect**.

**The URL has no path.** Many services serve MCP at a path such as `/mcp` or `/ds/mcp`; the bare domain usually answers 404 and never asks for a sign-in. Copy the exact endpoint from the service.

**The agent cannot see a tool.** Check the server is **Connected** and, under **Permissions**, the tool is neither **Hide** nor **Block**. A new session reloads the tool list.

**A change did not apply.** Finish the field with **Enter**, or leave it; checkboxes and menus save themselves. If the header stays on a failure, choose **Reload** and try again. As a last resort disable and re-enable the plugin.

**Sign-in keeps failing.** Use **Forget sign-in**, then **Sign in** again for a fresh link.

## Privacy and safety

- Tool arguments go to the server you configured, and results return to the conversation. Only connect servers you trust.
- For tools that change remote data, use **Ask** or **Block**.
- Sign-ins are stored locally and never written into configuration files.

## Feedback

- Issues: <https://github.com/nilzx/dsh-mcp-connector/issues>

## License

MIT