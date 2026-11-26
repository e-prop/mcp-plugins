# Nurtur's plugins for Claude

A [Claude Code plugin marketplace](https://code.claude.com/docs/en/plugin-marketplaces) for Nurtur's products. It holds only plugin manifests and skills: each plugin points Claude at an MCP server that lives in its product's own repository, behind that product's sign-in.

## Using it

In Claude Code (in the Claude desktop app, or the terminal), once:

```
/plugin marketplace add e-prop/mcp-plugins
/plugin install nurtur@nurtur
```

## Plugins

| Plugin | What it does | MCP server |
| --- | --- | --- |
| `nurtur` | `/nurtur:import-site <site id or name>` imports an estate agency's existing website into Nurtur Websites, from the site's setup wizard; `/nurtur:edit-site <site id or name>` edits a live site by talking it through, or works through its BugHerd tasks, asking before anything destructive or sweeping; `/nurtur:import-and-refine <site id>` imports a site and then refines it against the original, page by page, with the plugin's `refine-site` workflow, in a Claude Code cloud session (see below). Brings BugHerd's (`mcp.bugherd.com`) and Atlassian's (`mcp.atlassian.com`) MCP servers too, to work through BugHerd tasks and raise what needs a developer on the EP board, labelled `websites_mcp`. Needs a Nurtur account with the "import websites" permission, and Claude in Chrome for imports. | `websites` repository, `routes/ai.php` |
| `nurtur-uat` | The same, against UAT (`mcp.websites.uat.nurtur.digital`), for testing: `/nurtur-uat:import-site`, `/nurtur-uat:edit-site` and `/nurtur-uat:import-and-refine`. UAT's setup wizard shows it. | the same, on UAT |
| `members-hub` | Answers questions from Nurtur's members hubs (their pages, news, events, files, private knowledge bank, and the products each hub uses) as the signed-in user, on the hub they were last on; `list-hubs` and `open-hub` move between hubs. Needs a role that may use the hub assistant, on a hub with its assistant switched on. | `property-logic` repository, `routes/ai.php` |
| `members-hub-uat` | The same, against UAT (`api.members.uat.nurtur.tech`), for testing. | the same, on UAT |

## Import and refine

`/nurtur:import-and-refine <site id>` runs unattended for hours, so it runs in a Claude Code cloud session rather than on someone's computer, with a headless browser (`skills/import-and-refine/browser.cjs`, driving the Chrome cloud sessions come with) in place of Claude in Chrome. Run anywhere else, it stops and says how to set up:

1. a cloud environment named `nurtur-web-migrations`, with **Network access** set to **Full**;
2. this marketplace's plugin added to the person's claude.ai account (claude.ai/customize/plugins);
3. Nurtur Websites added as a claude.ai connector (claude.ai/customize/connectors), as cloud sessions reach remote MCP servers through connectors.

It imports the site with `import-site`, unless it's imported already, when it asks the person to confirm the site first. Then it starts the plugin's `refine-site` workflow (`workflows/refine-site.js`, which a plugin ships and Claude Code runs as `/nurtur:refine-site`):
- **Site-wide first.** It refines the brand, header, footer and shared designs.
- **Then pages, several at once.** In each page's loop, an evaluator compares the page with the original, by screenshots and the DOM, at desktop and phone widths, and scores it out of 100. A CMS operator fixes the evaluator's feedback with the `websites` tools, in the page's draft. They go round until the page scores 92 or more, or for at most 5 rounds.
- **An orchestrator checks in** between rounds and stops loops that are stuck.
- **An exceptions agent writes up** what the CMS couldn't do, on a gap analysis register.

`nurtur-dev`'s copy can't reach Sail from the cloud; it's kept only so the skills stay the same.

## Adding a plugin

Any of Nurtur's projects can add one: a folder under `plugins/` with `.claude-plugin/plugin.json`, an `.mcp.json` naming its server's address, and its skills, listed in `.claude-plugin/marketplace.json`. Keep the method an agent follows on the server, where it can change without a plugin release, and keep anything private out of this repository: it is public, so people without GitHub access can install it.

Bump a plugin's `version` when it changes, so Claude offers the update.

A plugin's server address is fixed in its `.mcp.json`: an address taken from the environment stops the desktop app signing in. So each environment is a plugin of its own, `nurtur`, `nurtur-uat` and `nurtur-dev`, whose skills are kept the same: change `nurtur`, `nurtur-uat` and `nurtur-dev` together. Each holds a copy: Claude Code installs a plugin by copying it, and leaves a symbolic link out, so a plugin linking to another's skills is installed without them.

## Developing locally

`dev/` is a second marketplace, `nurtur-dev`, whose plugin `nurtur-dev` connects to the MCP servers running in Sail. Its skills are a copy of the production plugin's. From a checkout:

```
/plugin marketplace add ~/Documents/GitHub/mcp-plugins/dev
/plugin install nurtur-dev@nurtur-dev
```

Its plugin is `nurtur-dev`, so its commands are `/nurtur-dev:import-site` and `/nurtur-dev:edit-site`, and never clash with production's when both are installed.

The desktop app won't sign in to an `http` address, so test against Sail in the terminal (`claude --chrome`).
