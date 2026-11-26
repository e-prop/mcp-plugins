---
description: Import an estate agency's existing website into Nurtur Websites and then refine it against the original, page by page, until each page passes an independent evaluation. Give the site's id. Runs in a Claude Code cloud session in the nurtur-web-migrations environment, with a headless browser in place of Claude in Chrome. A site that's already imported goes straight to refinement, once you confirm it's the right one. What the CMS can't do ends up on a gap analysis register.
argument-hint: "<site id>"
---

Import, then refine, an estate agency's website on Nurtur Websites: `$ARGUMENTS`.

There are two stages. The import is this plugin's `import-site` skill, run to the end as its best effort, which leaves the site set up and open for editing. The refinement is this plugin's `refine-site` workflow: an evaluator compares each page with the same page on the agency's existing website, a CMS operator fixes what it finds, and they go round until the page passes, with an orchestrator watching each loop and an exceptions agent writing up what the CMS couldn't do.

## 1. Check this is a cloud session

Run `echo "$CLAUDE_CODE_REMOTE"`. If it doesn't print `true`, this isn't a Claude Code cloud session: stop here, do nothing else, and tell the person how to get one. This skill needs one so it can run unattended for hours with its own browser. Say:

1. Open Claude Code on the web (claude.ai/code), or a cloud session in the Claude desktop app.
2. Create the environment once. On the new-session screen, select the environment control (the first control in the row under the message box), then **New environment**. Name it `nurtur-web-migrations`, set **Network access** to **Full**, and select **Add environment**.
3. Add Nurtur's plugins to their claude.ai account, once, at claude.ai/customize/plugins: the marketplace `e-prop/mcp-plugins`, and this plugin.
4. Add Nurtur Websites as a connector, once, at claude.ai/customize/connectors, and sign in to it with their Nurtur account. Cloud sessions reach a remote MCP server through a connector, not a plugin's sign-in. Give them the address from this plugin's `.mcp.json` (`cat "${CLAUDE_PLUGIN_ROOT}/.mcp.json"`, the `websites` server's `url`).
5. Start a new cloud session in the `nurtur-web-migrations` environment, and run this command again there, with the same site id.

## 2. Check the tools

You need the `websites` tools: from the connector, named after it, or from this plugin. Use whichever answers. If neither is there, or they ask for a sign-in that can't happen here, stop and give the person steps 4 and 5 above. If they refuse for lack of permission, stop and say so: importing needs the "import websites" permission.

Then set up the headless browser, which stands in for Claude in Chrome throughout:

```
node "${CLAUDE_SKILL_DIR}/browser.cjs" install
```

It drives the Chrome cloud sessions come with. If it fails because it can't reach npm, the environment's network access isn't Full: tell the person to set it to Full in the environment's settings (the settings icon on its row in the environment menu), start a new session, and run this again. Stop there.

## 3. Find the site

`$ARGUMENTS` should be the site's id, a number. If it's a name, look it up with `find_sites`. If exactly one site fits, use it; if several do, list them with their addresses and ask which. If nothing was given, ask for the site's id.

Work out where it has got to:
- `find_sites` with `waiting_for_import` set lists the sites waiting for an import that the person can import now. If the site is there, it **needs importing**.
- Otherwise open it with `open_site`, giving its id. If it opens, it's set up and live in the CMS: it's **already imported**.
- If neither works, say what the tools said (being imported by someone else, still in its setup wizard, not found) and stop.

Now check the browser can reach everything. With the site's preview address and its existing website's address (`source_url`, from `get_site` or `find_sites`), run `node "${CLAUDE_SKILL_DIR}/browser.cjs" check <address>` on each. Also run `curl -sS -o /dev/null -w "%{http_code}" <the websites server's url>`; any HTTP status means it can be reached. If any check can't connect, the environment's network access isn't Full: tell the person, as in step 2, and stop.

## 4. Confirm, once

This is the only question you ask; everything after it runs to the end without the person.

- **Already imported:** show the site's name, its id, its preview address and its admin address. Ask whether they definitely want to refine this site, and wait for a clear yes.
- **Needs importing:** show the same, and its existing website's address. Say it will be imported and then refined, unattended, and may run for hours. Wait for a clear yes.

Say, either way, what the refinement does without asking. It changes pages in drafts and publishes the ones it has improved. It changes and creates designs, and changes the brand, section themes, header, footer, menus and global modules, to match the original. It may build a page the original has that the new site lacks. It never archives a page, and never changes redirects, indexing, robots.txt, the holding page, domains, users or billing. Their yes is the approval for all of that, for this site, in this session. If they say no, stop.

If Claude Code asks permission for tools as you work, suggest they allow the `websites` tools, Bash and the Workflow tool for the session, so nothing waits on them.

## 5. Import, if it needs importing

Skip this step if the site is already imported.

Use this plugin's `import-site` skill, with the site's id, and follow it and the method it fetches to the end, until `finish_import` succeeds. This session differs from what they expect in two ways:
- **There's no Claude in Chrome. Use the headless browser instead, everywhere.** Don't ask the person to switch Chrome on, or to give it access to sites. Wherever the method says to look in Chrome, use these commands:
  - to see a page, `node "${CLAUDE_SKILL_DIR}/browser.cjs" shot <url> <file.png> --tiles`, then look at the pictures with Read;
  - for a page's structure and styles, `outline <url>` and `styles <url> <css>`;
  - for anything from the DOM, `eval <url> "<javascript>"`;
  - for a phone, add `--width 390`; to resize, set `--width`;
  - to open drawers, menus and drop-downs, `--click <css>`; for hover colours, `--hover <css>`;
  - for sideways scrolling, `check <url> --width 390`.

  Each command opens its own browser, so helpers can use it at the same time. Give every helper these commands in its brief, in place of Claude in Chrome. Keep screenshots under `$HOME/nurtur-import/<site id>/`.
- **Nobody is watching.** Don't stop for anything the method doesn't stop for.

The import's result is its best effort; the refinement improves on it. `finish_import` moves the site out of import and into the CMS proper, live there and editable, and the method ends with it. If `finish_import` refuses because something is outstanding, deal with what it lists, as the method says, and call it again.

Before moving on, check the content and media came across. Open the site with `open_site` and read `get_site`: every page should be there and `pages_to_build` empty. If the original has a blog, news, testimonials or area guides, `list_blogs` and the pages should show them, with the original's images. If the content import never ran, run it yourself with `import_content`, as its description says, and wait for it. That's the only thing refinement needs from the import.

## 6. Refine

1. Open the site with `open_site`, giving its id, for its key, and read `get_site` for its name, `preview_url`, `admin_url` and `source_url`.
2. Make a work folder for screenshots and the register, `$HOME/nurtur-refine/<site id>`, and get its full path (`echo "$HOME/nurtur-refine/<site id>"`). Get the browser's full path too: `echo "${CLAUDE_SKILL_DIR}/browser.cjs"`. The refinement sees pages only through this headless browser, never Claude in Chrome or any other browser tool, even if one is connected.
3. Run the Workflow tool with `scriptPath` set to `${CLAUDE_PLUGIN_ROOT}/workflows/refine-site.js`, and `args` as a JSON object (not a string):

   ```json
   {
     "site": { "id": 1234, "name": "…", "key": "<the key from open_site>", "preview_url": "…", "admin_url": "…", "source_url": "…" },
     "browser": "node \"<the browser's full path>\"",
     "work_dir": "<the work folder's full path>",
     "pass_score": 92,
     "max_rounds": 5,
     "page_concurrency": 4
   }
   ```

   It runs in the background. Wait for it to finish, and don't change the site while it runs: it is changing it, several pages at once.

What it does:
- **Plan.** It pairs every page of the new site with the original page it was rebuilt from.
- **Site-wide.** It refines the shared parts first, judged on the homepage and one other page: the brand, themes, header, footer, menus and shared designs.
- **Pages.** It refines several pages at once, each in its own loop:
  - The evaluator compares the page with the original, at desktop and phone widths, by screenshots and the DOM. It scores the page out of 100 against a fixed rubric, and lists only genuine differences, each with evidence and a fix.
  - The CMS operator makes the fixes in the page's draft, and may build new designs where the library has nothing that fits.
  - The evaluator checks the work and scores it again.
- **When a loop stops.** A page passes at 92 or more with no blockers. Otherwise it stops after 5 rounds of fixes, or sooner if the orchestrator decides the loop is stuck. A page that got closer to the original has its draft published.
- **Shared fixes.** Changes the pages need in shared parts are made once, afterwards, and those pages are checked again.
- **Gaps.** What couldn't be done goes to an exceptions agent, and then to the gap analysis register.

If it fails part-way, run it again with the same `scriptPath`, `args` and `resumeFromRunId`: finished work is reused.

## 7. Report

When it finishes, tell the person:
- how many pages passed, and the average score before and after;
- each page's score before and after, and why any page that didn't pass stopped;
- the site's preview and admin addresses;
- where the report and register are: `report.md` and `gap-register.md` in the work folder.

Show the gap analysis register's entries as a table: ID, title, category, severity, pages. Then offer to raise them for Nurtur's developers on the EP board in Jira, labelled `websites_mcp`, as `how_to_edit` describes under "Raising work for development". Raise nothing without the person's yes. A cloud session reaches Atlassian through a claude.ai connector too, so if its tools aren't here, give them the register to raise by hand.
