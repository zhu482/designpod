# DesignPod CLI

Chat with your DesignPod agents and delegate tasks from a terminal or script.

## Install

Requires Node.js 24 or later.

## Connect to DesignPod

In DesignPod, open **Settings → API keys** and create a key. Run `designpod login`
(or the transitional `odb` alias) and enter your DesignPod server URL and API key when prompted.

```sh
designpod login
designpod bots
```

## Chat and delegate tasks

Use a bot's exact name or the ID shown by `designpod bots`. The examples use a bot
named `Research`.

```sh
designpod chat Research "Summarize this week's release notes"
designpod task create Research "Compare these three vendors and report back"
designpod task get TASK_ID
designpod task wait TASK_ID
designpod task send TASK_ID "Include pricing in the comparison"
```

Replace `TASK_ID` with the ID printed by `designpod task create`. Add `--wait` to
`task create` or `task send` to wait in the same command. Add `--json` to bot,
chat, or task commands for machine-readable output. For scripts, set
`LOOM_URL`/`ODB_URL` and `LOOM_API_KEY`/`ODB_API_KEY` to override the saved login.

Run `designpod --help` for command options.
