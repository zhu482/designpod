# Open DesignBot CLI

Chat with your Open DesignBot agents and delegate tasks from a terminal or script.

## Install

Requires Node.js 24 or later.

## Connect to Open DesignBot

In Open DesignBot, open **Settings → API keys** and create a key. Run `odb login`
and enter your Open DesignBot server URL and API key when prompted.

```sh
odb login
odb bots
```

## Chat and delegate tasks

Use a bot's exact name or the ID shown by `odb bots`. The examples use a bot
named `Research`.

```sh
odb chat Research "Summarize this week's release notes"
odb task create Research "Compare these three vendors and report back"
odb task get TASK_ID
odb task wait TASK_ID
odb task send TASK_ID "Include pricing in the comparison"
```

Replace `TASK_ID` with the ID printed by `odb task create`. Add `--wait` to
`task create` or `task send` to wait in the same command. Add `--json` to bot,
chat, or task commands for machine-readable output. For scripts, set
`ODB_URL` and `ODB_API_KEY` to override the saved login.

Run `odb --help` for command options.
