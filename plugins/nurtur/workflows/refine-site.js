export const meta = {
  name: 'refine-site',
  description: 'Refine an imported Nurtur Websites site against the agency website it was migrated from: evaluate, fix and re-evaluate each page until it passes',
  whenToUse: 'Started by the import-and-refine skill (/nurtur:import-and-refine), once the site is imported and open for editing, in the nurtur-web-migrations cloud environment. Not for running on its own.',
  phases: [
    { title: 'Plan', detail: 'pair each page of the new site with the original page it was rebuilt from' },
    { title: 'Site-wide', detail: 'brand, themes, header, footer, menus and shared designs, judged on the homepage and one other page' },
    { title: 'Pages', detail: 'evaluate, fix and re-evaluate each page, several at once, with the orchestrator checking each loop' },
    { title: 'Shared fixes', detail: 'shared changes the pages asked for, then a final check of those pages' },
    { title: 'Gaps', detail: 'what the CMS could not do, as a gap analysis register' },
    { title: 'Report', detail: 'scores before and after, what changed, what is left' },
  ],
}

// ---------------------------------------------------------------------------
// Settings, from the import-and-refine skill.
// ---------------------------------------------------------------------------

const site = args && args.site
if (!site || !site.id || !site.key || !site.source_url || !args.browser || !args.work_dir) {
  throw new Error('Start this from the import-and-refine skill, such as /nurtur:import-and-refine <site id>: it checks the site and the environment first, then passes this workflow the site, its editing key, the browser and a work folder.')
}
const PASS = args.pass_score || 92
const MAX_ROUNDS = args.max_rounds || 5
const CONCURRENCY = Math.max(1, Math.min(args.page_concurrency || 4, 8))
const MAX_PAGES = args.max_pages || 40
const BROWSER = args.browser
const WORK = args.work_dir.replace(/\/$/, '')

// Evaluating and editing are judged by eye: Opus reads screenshots best.
const EVALUATOR = { model: 'opus', effort: 'high' }
const OPERATOR = { model: 'opus' }
const LIGHT = { effort: 'low' }

// ---------------------------------------------------------------------------
// What every agent is told.
// ---------------------------------------------------------------------------

const CONTEXT = `
You are one agent in an automated refinement of an estate agency website that has been migrated onto Nurtur Websites. Nobody is watching or can be asked anything while it runs: do your part completely, then return.

The site: ${site.name} (site id ${site.id}). New site: ${site.preview_url}. The original agency website it was migrated from, and must look like: ${site.source_url}. The new site isn't live to the public yet, so nothing here disturbs visitors.

Tools
- The \`websites\` tools from Nurtur Websites (get_site, get_design_guide, list_designs, get_design, save_design, save_page, save_chrome, save_menu, save_global_module, save_theme, update_site_settings, update_page_settings, publish_draft, discard_draft, import_content, get_guide, measure_remote_page and the rest). Load them with ToolSearch (search "websites get_site save_page"). Give \`${site.key}\` as \`website\` to every one; if a tool says that key is unknown or expired, call \`open_site\` with site ${site.id} for a fresh one.
- \`open_site\` returns a \`how_to_edit\` guide written for editing with a person in the conversation. Follow its working rules (drafts, revisions, built-in designs never edited), but not its "ask first" list: the person who started this gave standing approval, at the start, for everything listed under "Allowed" below, and there is nobody to ask. Where a tool needs \`confirmed\` for something allowed, pass \`confirmed: true\`.
- A headless browser. Use only this to see pages: never Claude in Chrome or any other browser tool, even if one is connected, and even where how_to_edit mentions Chrome. Every command opens its own browser, so it's safe to use alongside other agents:
  ${BROWSER} shot <url> <file.png> [--tiles | --full | --selector <css>] [--width 390]   screenshots; --tiles cuts the whole page into screen-sized pictures, which you then look at with Read
  ${BROWSER} outline <url> [--width 390]   the page as bands top to bottom: heights, backgrounds, headings and their fonts, text, images and their sizes, buttons and their colours, columns
  ${BROWSER} styles <url> <css> [<css> ...] [--all] [--hover <css>] [--click <css>]   computed styles and boxes of elements, optionally while hovered or after a click
  ${BROWSER} eval <url> "<javascript>"   anything else from the page's DOM, returned as JSON
  ${BROWSER} check <url> [--width 390]   status, title, height, and whether the page scrolls sideways
  Pages load at 1440px wide unless you give --width; use --width 390 for a phone. Cookie banners are accepted automatically. Use --click to open drawers, menus and drop-downs, and --hover for hover colours.
- Save every screenshot under ${WORK}/ in the folder you're given, never anywhere else.

How the platform differs from any original, by design (never a fault, never feedback):
- Sections keep to the platform's own content width, however wide or narrow the original's content runs; everything else is matched within that width.
- Property listings, reviews, news and anything else from live data differ from day to day: compare how they are laid out and what each shows, never which properties or posts appear.
- The Guild of Property Professionals' membership block is a built-in module, the same on every member's site.
- A "site by" credit naming the agency's old platform becomes Nurtur's; any other credit, such as a marketing agency's, is kept.
- Cookie banners, chat widgets, pop-ups and animations mid-play are not part of the comparison.
- Third-party widgets (reviews, valuations, maps) may draw slightly differently; compare their place, size and frame, not their inner pixels.
`

const ALLOWED_PAGE = `
Allowed, for this page: change its sections, modules, settings, copy, images, alt text, backgrounds, themes per section and layout, in its draft (save_page on an existing page saves to its draft, and keeps saving to that draft); change a design only this page uses; make new designs of the site's own (save_design) and use them on this page; import content (import_content) if this page needs content the import missed.
Not yours: the brand, section themes, header, footer, menus, global modules, site settings, and any design another page uses (get_site shows which pages use each design). If the fix lies in one of those, don't change it: describe it under shared_requests and it will be made once for every page. If one section of this page genuinely differs from the other pages using its design, make a copy of that design (get_design, then save_design without an id) and switch only this page to the copy.
Never: publish or discard the draft (that's done after the loop), archive pages, change redirects, indexing, robots.txt, the holding page, domains or anything to do with billing.
`

const ALLOWED_SITE = `
Allowed, site-wide: the brand (colours, fonts, type scale, heading weight and case, corners, logo), section themes, the header and footer (save_chrome), menus (save_menu), global modules (save_global_module, with confirmed: true), designs used on several pages, and site settings that change how the site looks.
Not yours: a page's own sections (each page has its own refinement loop after this one), unless the shared change can't be seen without them.
Never: archive pages, change redirects, indexing, robots.txt, the holding page, domains or anything to do with billing.
`

const NEW_MODULES = `
The module library isn't limited to the built-in designs. When no existing design can show what the original has, build a new design of the site's own with save_design, from the design format's blocks (get_design_guide lists them, from boxes, headings, images and buttons to carousels, tabs, accordions, drawers, forms, maps and widgets), under the module that fits it best. Only something the design format genuinely can't express, after you've tried, is a gap in the CMS.
`

const RUBRIC = `
Score the new page out of 100 against the original, as a visitor comparing them side by side would judge it, with these weights:
- layout, 25: the same sections in the same order, with the same arrangement, columns and widths
- content, 25: the same headings, copy, images, links, buttons and forms, each in its place
- typography, 15: font family, size, weight, line height, letter spacing and case
- colour_and_imagery, 15: colours, backgrounds, overlays, image sizes, shapes and crops, borders, and hover colours
- spacing, 10: padding, margins, gaps, section heights and alignment
- phone, 10: at 390px the page stacks as the original does, and never scrolls sideways
Give each category its share (layout out of 25 and so on); the score is their sum. As a guide: 100 is indistinguishable apart from the platform's differences listed above; 92 to 99 is the same page with small differences a careful eye notices; 80 to 91 is clearly the same page with differences anyone would notice; 60 to 79 has missing or rearranged sections; below 60 isn't recognisably the same page.

Feedback items are genuine differences only: each must be one a visitor would notice, or a measured difference beyond these tolerances: font size more than 2px, spacing or a section's height more than 15% or 16px, a colour visibly different, an image clearly a different shape or crop, a missing or extra element. Never raise an item to have something to say, and never raise one of the platform's differences above. A page that matches gets no items: that is the outcome we want, and saying so is the right answer.
Severity: blocker, something missing, broken or wrong that a visitor would see as an error (a missing section, a broken image or link, the page scrolling sideways on a phone); major, a clear difference anyone would notice; minor, one a careful eye would notice.
Each item says where (the section, by its heading or position, and the element), the viewport (desktop, phone or both), the problem, the evidence (the original's value and the new site's, measured where you can, such as "heading 48px/700 on the original, 36px/600 here"), and the fix, in the CMS's terms where you can (which module, design or setting, and what to change it to). Mark it shared when the fix lies in the header, footer, brand, a section theme, a menu, a global module or a design other pages use, rather than in this page.
`

// ---------------------------------------------------------------------------
// Schemas.
// ---------------------------------------------------------------------------

const PLAN_SCHEMA = {
  type: 'object',
  properties: {
    homepage: { type: 'object', properties: { new_url: { type: 'string' }, original_url: { type: 'string' } }, required: ['new_url', 'original_url'] },
    second_page: { type: 'object', properties: { name: { type: 'string' }, new_url: { type: 'string' }, original_url: { type: 'string' } }, required: ['name', 'new_url', 'original_url'] },
    pages: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          key: { type: 'string', description: 'short unique slug, letters, digits and dashes' },
          page_id: { type: 'integer', description: 'the new page id, or 0 if the new site has no such page yet' },
          name: { type: 'string' },
          type: { type: 'string' },
          new_url: { type: 'string', description: 'where to see the page on the new site, its draft preview if it has a draft; empty if missing' },
          original_url: { type: 'string' },
          notes: { type: 'string' },
        },
        required: ['key', 'page_id', 'name', 'type', 'new_url', 'original_url', 'notes'],
      },
    },
    unmatched_original: { type: 'array', items: { type: 'object', properties: { url: { type: 'string' }, title: { type: 'string' }, reason: { type: 'string' } }, required: ['url', 'reason'] } },
    skipped: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, reason: { type: 'string' } }, required: ['name', 'reason'] } },
  },
  required: ['homepage', 'second_page', 'pages', 'unmatched_original', 'skipped'],
}

const EVAL_SCHEMA = {
  type: 'object',
  properties: {
    score: { type: 'integer', minimum: 0, maximum: 100 },
    categories: {
      type: 'object',
      properties: {
        layout: { type: 'integer' }, content: { type: 'integer' }, typography: { type: 'integer' },
        colour_and_imagery: { type: 'integer' }, spacing: { type: 'integer' }, phone: { type: 'integer' },
      },
      required: ['layout', 'content', 'typography', 'colour_and_imagery', 'spacing', 'phone'],
    },
    summary: { type: 'string', description: 'two or three sentences: how close it is, and what matters most' },
    previous_items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          status: { type: 'string', enum: ['resolved', 'partly', 'unresolved', 'worse', 'withdrawn'] },
          note: { type: 'string' },
        },
        required: ['id', 'status'],
      },
    },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          severity: { type: 'string', enum: ['blocker', 'major', 'minor'] },
          where: { type: 'string' },
          viewport: { type: 'string', enum: ['desktop', 'phone', 'both'] },
          problem: { type: 'string' },
          evidence: { type: 'string' },
          fix: { type: 'string' },
          shared: { type: 'boolean' },
        },
        required: ['severity', 'where', 'viewport', 'problem', 'evidence', 'fix', 'shared'],
      },
    },
  },
  required: ['score', 'categories', 'summary', 'previous_items', 'items'],
}

const OPERATE_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          status: { type: 'string', enum: ['done', 'partly', 'cannot', 'disagree'] },
          change: { type: 'string', description: 'what you changed, with tool and design or module names' },
          reason: { type: 'string', description: 'for partly, cannot or disagree: why, and what you tried' },
        },
        required: ['id', 'status', 'change'],
      },
    },
    draft_preview_url: { type: 'string', description: "the page's draft preview address from get_site, or empty" },
    page_id: { type: 'integer', description: 'a page you built: its new page id' },
    designs_made: { type: 'array', items: { type: 'string' } },
    shared_requests: {
      type: 'array',
      items: { type: 'object', properties: { what: { type: 'string' }, why: { type: 'string' }, where: { type: 'string' } }, required: ['what', 'why'] },
    },
    cms_errors: { type: 'array', items: { type: 'string' }, description: 'tool errors that were the CMS failing (timeouts, 5xx, 403 blocks), not refusals with a reason' },
    summary: { type: 'string' },
  },
  required: ['items', 'draft_preview_url', 'shared_requests', 'cms_errors', 'summary'],
}

const WATCH_SCHEMA = {
  type: 'object',
  properties: {
    decision: { type: 'string', enum: ['continue', 'redirect', 'escalate'] },
    reason: { type: 'string' },
    guidance_for_operator: { type: 'string' },
    guidance_for_evaluator: { type: 'string' },
  },
  required: ['decision', 'reason'],
}

const GAP_CATEGORIES = ['cms_capability', 'design_format', 'shared_design', 'content', 'data_or_feed', 'third_party', 'environment', 'evaluation_disagreement']

const GAPS_SCHEMA = {
  type: 'object',
  properties: {
    gaps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'the capability that is missing, as development work' },
          category: { type: 'string', enum: GAP_CATEGORIES },
          severity: { type: 'string', enum: ['high', 'medium', 'low'] },
          description: { type: 'string' },
          evidence: { type: 'string' },
          tried: { type: 'string' },
          suggested_development: { type: 'string' },
          item_ids: { type: 'array', items: { type: 'string' } },
        },
        required: ['title', 'category', 'severity', 'description', 'evidence', 'tried', 'suggested_development'],
      },
    },
    summary: { type: 'string' },
  },
  required: ['gaps', 'summary'],
}

const REGISTER_SCHEMA = {
  type: 'object',
  properties: {
    entries: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' }, title: { type: 'string' }, category: { type: 'string' }, severity: { type: 'string' },
          pages: { type: 'array', items: { type: 'string' } }, description: { type: 'string' },
          tried: { type: 'string' }, suggested_development: { type: 'string' },
        },
        required: ['id', 'title', 'category', 'severity', 'pages', 'description', 'tried', 'suggested_development'],
      },
    },
    markdown_file: { type: 'string' },
    json_file: { type: 'string' },
  },
  required: ['entries', 'markdown_file', 'json_file'],
}

const DRAFT_SCHEMA = {
  type: 'object',
  properties: { done: { type: 'string', enum: ['published', 'discarded', 'no_draft', 'failed'] }, note: { type: 'string' } },
  required: ['done'],
}

// ---------------------------------------------------------------------------
// Helpers.
// ---------------------------------------------------------------------------

const slug = (text) => String(text || 'page').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'page'
const brief = (value) => JSON.stringify(value, null, 1)

async function retry(make, label) {
  const first = await make()
  if (first) return first
  log(`${label}: no answer, trying once more`)
  return await make()
}

// Shared across loops: CMS trouble lowers how many pages run at once.
let cmsErrors = 0
let activeLimit = CONCURRENCY
const sharedQueue = []

// ---------------------------------------------------------------------------
// The agents.
// ---------------------------------------------------------------------------

function evaluate(target, scope, round, history, guidance, phase) {
  const folder = `${WORK}/${scope === 'site' ? 'site-wide' : `pages/${target.key}`}/round-${round}`
  const previous = history.length ? history[history.length - 1] : null
  const previousItems = previous ? previous.items.filter((item) => scope === 'site' || !item.shared) : []
  const passedOn = scope === 'page' && history.length ? history[0].items.filter((item) => item.shared).map(({ where, problem }) => ({ where, problem })) : []
  const operatorReport = previous && previous.operate ? previous.operate.items : []
  const focus = scope === 'site'
    ? `You judge only what every page shares: the brand (fonts, colours, type scale, heading case and weight, corners, buttons and their hover colours), the header (and any drawer or menu it opens: open it with --click), the footer, and designs used on several pages. Each page's own sections are judged later, page by page: leave them out of the score and the items. Score the shared parts with the rubric, across both pairs of pages.`
    : `You judge this page's own content and sections. The header, footer and brand were refined site-wide already: mention them only if something there is plainly broken on this page, marked shared.`

  return agent(`${CONTEXT}
You are the EVALUATOR. You judge; you never change the site.

${focus}

Compare, at 1440px and at 390px:
${target.pairs.map((pair) => `- ${pair.label}: original ${pair.original_url}  against  new ${pair.new_url}`).join('\n')}
${target.notes ? `Notes from planning: ${target.notes}` : ''}

How to inspect, in ${folder}/:
1. Screenshot both pages with --tiles at 1440 and at 390, and look at each tile of both with Read, side by side by position.
2. Run outline on both at both widths, and compare band by band: order, heights, backgrounds, heading fonts, images, buttons, columns, and scrolls_sideways.
3. Where something looks different, measure it with styles on both pages (hover colours with --hover), so your evidence is numbers, not impressions.
${round > 1 ? `
This is round ${round}. The operator has worked on the last round's items. For every one of them, say in previous_items whether it is now resolved, partly, unresolved, worse, or withdrawn (if on a closer look it wasn't a genuine difference). Look at the page afresh, too: report new items only if they are genuine and you missed them before, or the operator's changes caused them. Don't repeat an item as new.
Last round's items:
${brief(previousItems.map(({ id, severity, where, problem, fix }) => ({ id, severity, where, problem, fix })))}
The operator's report on them:
${brief(operatorReport)}
${passedOn.length ? `Already passed on to the shared fixes pass, so don't raise them again:\n${brief(passedOn)}\n` : ''}` : ''}${guidance ? `\nThe orchestrator's note to you: ${guidance}\n` : ''}
${RUBRIC}`, { label: `evaluate:${target.key}:r${round}`, phase, schema: EVAL_SCHEMA, ...EVALUATOR })
}

function operate(target, scope, round, items, evaluation, history, guidance, phase) {
  const pair = target.pairs[0]
  const folder = `${WORK}/${scope === 'site' ? 'site-wide' : `pages/${target.key}`}/round-${round}/operator`
  const earlier = history.slice(0, -1).filter((h) => h.operate).map((h) => ({ round: h.round, score: h.score, report: h.operate.items }))

  return agent(`${CONTEXT}
You are the CMS OPERATOR. You make the evaluator's feedback real on the new site, with the websites tools.
${scope === 'site' ? ALLOWED_SITE : ALLOWED_PAGE}
${NEW_MODULES}
${scope === 'site'
    ? `The shared parts of the site, judged on: ${target.pairs.map((p) => `${p.label} (original ${p.original_url}, new ${p.new_url})`).join('; ')}.`
    : `The page: ${target.name} (page id ${target.page_id || 'none yet'}, ${target.type}). The original: ${pair.original_url}. The new page: ${pair.new_url}.`}

The evaluator scored it ${evaluation.score}/100 (pass mark ${PASS}): ${evaluation.summary}

Work through every item, most severe first:
${brief(items.map(({ id, severity, where, viewport, problem, evidence, fix }) => ({ id, severity, where, viewport, problem, evidence, fix })))}
${earlier.length ? `\nWhat was tried in earlier rounds, so you don't repeat what didn't work:\n${brief(earlier)}\n` : ''}${guidance ? `\nThe orchestrator's note to you: ${guidance}\n` : ''}
How to work:
1. Read get_site first, and get_design_guide before you change or make a design. Saving over something needs the revision you read it at; if a save is refused because it changed since, read it again and redo your change on top.
2. Make each fix, then look at the result with the browser (screenshots in ${folder}/) beside the original, and adjust until that item matches. ${scope === 'site' ? '' : "The page's changes are in its draft: find its draft preview_url in get_site, and look at that, not the live page."}
3. If a save fails because the request was blocked or too large (an HTTP 403 or 413, or no response), try once more in smaller pieces, such as long copy split across two text modules; if it still fails, note it under cms_errors with what the tool said.
4. If an item can't be done, say so with status cannot, what you tried, and why; if you think an item isn't a genuine difference, say disagree, and why. Never fake a fix, such as an image of text in place of real text.
5. Give every item's id back with its status.`, { label: `operate:${target.key}:r${round}`, phase, schema: OPERATE_SCHEMA, ...OPERATOR })
}

function orchestrate(target, scope, history, phase) {
  const rounds = history.map((h) => ({
    round: h.round,
    score: h.score,
    items: h.items.map(({ id, severity, problem }) => ({ id, severity, problem })),
    evaluator_on_previous: h.previous_items,
    operator: h.operate ? h.operate.items.map(({ id, status, reason }) => ({ id, status, reason })) : null,
  }))

  return agent(`You are the ORCHESTRATOR of an automated refinement of ${site.name}, a migrated estate agency website. An evaluator scores a ${scope === 'site' ? 'set of site-wide shared parts' : `page (${target.name})`} against the original website, out of 100 with a pass mark of ${PASS}, and lists genuine differences; a CMS operator fixes them; they go round at most ${MAX_ROUNDS} times. You check in between rounds, to keep the loop from getting blocked or spinning. You don't use tools: decide from the history.

The loop so far:
${brief(rounds)}

Decide:
- continue: the score is rising or the items are being resolved; the loop is working.
- redirect: it's working badly in a way a note can fix. For example the operator keeps trying the same thing that doesn't work (suggest another way, such as a new design rather than reworking settings), keeps changing the wrong thing, or saves fail; or the evaluator raises new minor items each round on a page already near the pass mark, or flips between resolved and unresolved (tell it to judge only genuine, stable differences). Write the note to whichever needs it.
- escalate: it's stuck. The same items stay unresolved or cannot be done after real attempts, or the score hasn't moved in two rounds, or they disagree about whether an item is genuine. The loop stops, and what's left goes to the exceptions agent as a possible gap in the CMS.
Be decisive: stopping a stuck loop is as valuable as continuing a working one.`, { label: `orchestrate:${target.key}:r${history.length}`, phase, schema: WATCH_SCHEMA, ...LIGHT })
}

function exceptions(target, scope, history, stopReason, phase) {
  return agent(`You are the EXCEPTIONS agent for an automated refinement of ${site.name}, a migrated estate agency website on Nurtur Websites. The refinement loop for ${scope === 'site' ? 'the shared, site-wide parts' : `the page ${target.name} (original ${target.pairs[0].original_url})`} ended without fully matching the original: ${stopReason}.

Below is every round: the evaluator's score, summary and items, its verdict on the previous round's items, and the CMS operator's report of what it changed, couldn't do, or disagreed with.
${brief(history.map((h) => ({ round: h.round, score: h.score, summary: h.summary, items: h.items, evaluator_on_previous: h.previous_items, operator: h.operate || null })))}

Work out what was left unresolved and why, and describe each underlying problem as a gap, grouped by the development work it needs (five items that all come down to "the hero can't take a video" are one gap). Categories:
- cms_capability: the CMS can't do it at all (a module, setting or behaviour that doesn't exist)
- design_format: the design format can't express it, even in a new design of the site's own
- shared_design: it needs a shared change the page loop wasn't allowed to make
- content: the content itself is missing or wrong (the import missed it, or the original's is unavailable)
- data_or_feed: it depends on live data or a feed (properties, reviews)
- third_party: a third party's widget or service
- environment: the tools or environment failed (saves blocked, timeouts, the browser)
- evaluation_disagreement: the operator believes it isn't a genuine difference, and the evidence supports that
Only call something cms_capability or design_format if the operator really tried, including a new design of the site's own built from the design format's blocks; otherwise say what should be tried next, in tried. Leave out anything resolved in the end.`, { label: `exceptions:${target.key}`, phase, schema: GAPS_SCHEMA })
}

function finishDraft(target, publish, phase) {
  return agent(`${CONTEXT}
The refinement of the page ${target.name} (page id ${target.page_id}) is finished. Read get_site and find the page.
${publish
    ? 'If it has a draft, publish it with publish_draft and confirmed: true: the refinement made it closer to the original than the page that is up now.'
    : 'If it has a draft, discard it with discard_draft and confirmed: true: the refinement left it further from the original than the page that is up now.'}
Return what you did (no_draft if it had none).`, { label: `${publish ? 'publish' : 'discard'}:${target.key}`, phase, schema: DRAFT_SCHEMA, ...LIGHT })
}

// ---------------------------------------------------------------------------
// One refinement loop: evaluate, check in, fix, until it passes or stops.
// ---------------------------------------------------------------------------

async function refine(target, scope, phase) {
  const history = []
  let evaluatorNote = ''
  let operatorNote = ''
  let best = -1
  let flat = 0
  let passed = false
  let stopReason = ''
  let baseline = null
  const seeded = (target.seed_items || []).map((item, n) => ({ ...item, id: `${target.key}-S${n + 1}` }))

  for (let round = 1; round <= MAX_ROUNDS + 1; round++) {
    const evaluation = await retry(() => evaluate(target, scope, round, history, evaluatorNote, phase), `evaluate ${target.key}`)
    if (!evaluation) {
      stopReason = 'the evaluator failed twice'
      break
    }
    const items = evaluation.items.map((item, n) => ({ ...item, id: `${target.key}-R${round}-${n + 1}` }))
    if (round === 1) items.push(...seeded)
    history.push({ round, score: evaluation.score, categories: evaluation.categories, summary: evaluation.summary, previous_items: evaluation.previous_items, items })
    if (baseline === null) baseline = evaluation.score

    // Shared items go to the shared fixes pass once, from the first look at the page.
    if (scope === 'page' && round === 1) {
      for (const item of items.filter((i) => i.shared)) sharedQueue.push({ ...item, page: target.name, page_url: target.pairs[0].new_url })
    }
    const fixable = scope === 'site' ? items : items.filter((i) => !i.shared)
    const blockers = fixable.filter((i) => i.severity === 'blocker')
    log(`${target.name}: round ${round}, ${evaluation.score}/100, ${fixable.length} item(s) to fix`)

    if (evaluation.score >= PASS && blockers.length === 0) {
      passed = true
      break
    }
    if (round > MAX_ROUNDS) {
      stopReason = `${MAX_ROUNDS} rounds of fixes without reaching ${PASS}`
      break
    }
    if (!fixable.length) {
      stopReason = 'below the pass mark, but what is left lies in shared parts of the site'
      break
    }

    // Check in: no progress for two rounds stops the loop outright.
    if (evaluation.score > best) {
      best = evaluation.score
      flat = 0
    } else {
      flat++
    }
    if (flat >= 2) {
      stopReason = `no improvement in two rounds (best ${best}/100)`
      break
    }
    if (round >= 2) {
      const check = await orchestrate(target, scope, history, phase)
      if (check && check.decision === 'escalate') {
        stopReason = `the orchestrator stopped it: ${check.reason}`
        break
      }
      evaluatorNote = (check && check.guidance_for_evaluator) || ''
      operatorNote = (check && check.guidance_for_operator) || ''
      if (check && check.decision === 'redirect') log(`${target.name}: orchestrator redirected the loop: ${check.reason}`)
    }

    const work = await retry(() => operate(target, scope, round, fixable, evaluation, history, operatorNote, phase), `operate ${target.key}`)
    if (!work) {
      stopReason = 'the CMS operator failed twice'
      break
    }
    history[history.length - 1].operate = work
    if (scope === 'page' && work.draft_preview_url) target.pairs[0].new_url = work.draft_preview_url
    for (const request of work.shared_requests || []) {
      sharedQueue.push({ severity: 'major', where: request.where || target.name, viewport: 'both', problem: request.what, evidence: request.why, fix: request.what, shared: true, page: target.name, page_url: target.pairs[0].new_url })
    }
    if ((work.cms_errors || []).length) {
      cmsErrors += work.cms_errors.length
      if (cmsErrors >= 3 && activeLimit > 1) {
        activeLimit = Math.max(1, Math.floor(activeLimit / 2))
        cmsErrors = 0
        log(`The CMS is struggling: running ${activeLimit} page loop(s) at once from now on`)
      }
    }
  }

  const last = history[history.length - 1]
  const cannot = history.some((h) => h.operate && h.operate.items.some((i) => i.status === 'cannot' || i.status === 'disagree'))
  let gaps = null
  if (!passed || cannot) {
    gaps = await exceptions(target, scope, history, passed ? 'it passed, but the operator could not do, or disagreed with, some items' : stopReason, 'Gaps')
  }

  return {
    key: target.key,
    name: target.name,
    page_id: target.page_id || null,
    original_url: target.pairs[0].original_url,
    new_url: target.pairs[0].new_url,
    baseline,
    score: last ? last.score : null,
    passed,
    rounds: history.length,
    stop_reason: passed ? null : stopReason,
    open_items: last ? last.items.filter((i) => scope === 'site' || !i.shared).map(({ id, severity, where, problem }) => ({ id, severity, where, problem })) : [],
    designs_made: history.flatMap((h) => (h.operate && h.operate.designs_made) || []),
    gaps: gaps ? gaps.gaps : [],
  }
}

// ---------------------------------------------------------------------------
// Plan.
// ---------------------------------------------------------------------------

phase('Plan')
const plan = await retry(() => agent(`${CONTEXT}
You are the PLANNER. Pair every page of the new site with the page of the original website it was rebuilt from, so each can be compared.

1. Read get_site: its pages, with their ids, paths, types, preview_url and any draft's preview_url.
2. Find the original's pages: its menus and footer links (outline the homepage, open any drawer menu with --click), and its sitemap.xml if it has one (eval with fetch, or the browser).
3. Pair them. For each new page give: a short unique key, its page id, name and type, new_url (its draft's preview_url if it has a draft, otherwise its preview_url), and the original page's full address, plus anything the comparison should know in notes (a carousel, a form, a map, a drawer).
   - The property search results page pairs with the original's search results page; the property details page with one of the original's property pages, and the new site's page for a property of the same kind (find one by following a result from the new site's search page), noting both are examples of a template.
   - The page-not-found page pairs with the original's 404 (an address that doesn't exist on it).
   - Repeated pages, such as blog posts, area guides and office pages: one example of each kind, noting it stands for the rest; list the others under skipped.
   - A page the original has that the new site hasn't: include it with page_id 0 and an empty new_url, and say so in notes.
   - Original pages that aren't worth comparing (a login, a third party's portal, a file): list under unmatched_original with the reason.
4. Choose the pair the site-wide pass judges the shared parts on: the homepage, and second_page, one ordinary content page with typical sections.
Up to ${MAX_PAGES} pages; if there are more, keep the most visited kinds (home, search, details, valuation, contact, about, selling, letting) and list the rest under skipped.`, { label: 'plan', phase: 'Plan', schema: PLAN_SCHEMA, ...OPERATOR }), 'plan')

if (!plan) throw new Error('The planner failed twice: no pages to refine.')
const used = new Set()
const pages = plan.pages.slice(0, MAX_PAGES).map((page) => {
  let key = slug(page.key || page.name)
  while (used.has(key)) key = `${key}-x`
  used.add(key)
  return { key, page_id: page.page_id, name: page.name, type: page.type, notes: page.notes, missing: !page.new_url || !page.page_id, pairs: [{ label: page.name, original_url: page.original_url, new_url: page.new_url }] }
})
if (plan.pages.length > MAX_PAGES) log(`Refining ${MAX_PAGES} of ${plan.pages.length} pages; the rest are in the report`)
log(`${pages.length} page(s) to refine, ${plan.unmatched_original.length} original page(s) not compared, ${plan.skipped.length} skipped`)

// ---------------------------------------------------------------------------
// Site-wide first, so every page loop starts from the right brand and chrome.
// ---------------------------------------------------------------------------

phase('Site-wide')
const siteTarget = {
  key: 'site-wide',
  name: 'Site-wide (brand, header, footer, shared designs)',
  type: 'site-wide',
  notes: '',
  pairs: [
    { label: 'Homepage', original_url: plan.homepage.original_url, new_url: plan.homepage.new_url },
    { label: plan.second_page.name, original_url: plan.second_page.original_url, new_url: plan.second_page.new_url },
  ],
}
const siteWide = await refine(siteTarget, 'site', 'Site-wide')

// ---------------------------------------------------------------------------
// Pages, several at once.
// ---------------------------------------------------------------------------

phase('Pages')
const queue = pages.slice()
const results = []
let finished = 0

async function pageLoop(page) {
  if (page.missing) {
    const built = await retry(() => agent(`${CONTEXT}
You are the CMS OPERATOR. The new site has no page for the original's ${page.pairs[0].original_url} (${page.name}). Build it, like for like, with save_page: a new page goes live as it's saved, which is fine as the site isn't public yet. Use the shared designs the other pages use where they fit, and make designs of the site's own where they don't.
${ALLOWED_PAGE}
${NEW_MODULES}
Look at it beside the original with the browser (screenshots in ${WORK}/pages/${page.key}/build/) before you finish. Menus aren't yours: if it should be in a menu, say so under shared_requests. Return the new page's preview_url as draft_preview_url, and its page id as page_id.`, { label: `build:${page.key}`, phase: 'Pages', schema: OPERATE_SCHEMA, ...OPERATOR }), `build ${page.key}`)
    if (!built || !built.draft_preview_url) {
      return { key: page.key, name: page.name, original_url: page.pairs[0].original_url, passed: false, score: null, baseline: null, rounds: 0, stop_reason: 'the page was missing and could not be built', open_items: [], designs_made: [], gaps: [] }
    }
    page.pairs[0].new_url = built.draft_preview_url
    page.page_id = built.page_id || 0
    for (const request of built.shared_requests || []) sharedQueue.push({ severity: 'major', where: page.name, viewport: 'both', problem: request.what, evidence: request.why, fix: request.what, shared: true, page: page.name, page_url: page.pairs[0].new_url })
  }

  const result = await refine(page, 'page', 'Pages')

  // The draft holds this loop's page changes: publish it if the page got closer.
  if (result.page_id && result.score !== null && result.baseline !== null) {
    const publish = result.passed || result.score >= result.baseline
    const draft = await finishDraft(page, publish, 'Pages')
    result.draft = draft ? draft.done : 'failed'
  }

  return result
}

await parallel(Array.from({ length: CONCURRENCY }, (_, worker) => async () => {
  while (queue.length && worker < activeLimit) {
    const page = queue.shift()
    const result = await pageLoop(page)
    results.push(result)
    finished++
    log(`Pages: ${finished}/${pages.length} finished, ${results.filter((r) => r.passed).length} passed`)
  }
}))
// A worker that stopped when the CMS struggled leaves pages for the rest; finish them one at a time.
while (queue.length) {
  const result = await pageLoop(queue.shift())
  results.push(result)
  finished++
  log(`Pages: ${finished}/${pages.length} finished, ${results.filter((r) => r.passed).length} passed`)
}

// ---------------------------------------------------------------------------
// Shared fixes the pages asked for, made once, then a final check of those pages.
// ---------------------------------------------------------------------------

phase('Shared fixes')
let sharedResult = null
const rechecks = []
if (sharedQueue.length) {
  log(`${sharedQueue.length} shared change(s) asked for by the pages`)
  const affected = [...new Set(sharedQueue.map((item) => item.page))]
  const sharedTarget = {
    key: 'shared-fixes',
    name: 'Shared fixes asked for by pages',
    type: 'site-wide',
    notes: `Pages found these differences in shared parts of the site; they come first in round 1, merged where they're the same: ${brief(sharedQueue.map(({ page, where, problem, evidence }) => ({ page, where, problem, evidence })))}`,
    seed_items: sharedQueue.map(({ severity, where, viewport, problem, evidence, fix, page }) => ({ severity, where: `${page}: ${where}`, viewport, problem, evidence, fix, shared: true })),
    pairs: siteTarget.pairs.concat(results.filter((r) => affected.includes(r.name) && r.new_url).slice(0, 3).map((r) => ({ label: r.name, original_url: r.original_url, new_url: r.new_url }))),
  }
  sharedResult = await refine(sharedTarget, 'site', 'Shared fixes')

  // The page drafts are published by now, so recheck the live preview of each.
  const toCheck = results.filter((r) => affected.includes(r.name) && r.page_id)
  const checked = await parallel(toCheck.map((r) => () => {
    const page = pages.find((p) => p.key === r.key)
    const target = { ...page, key: `${page.key}-final`, pairs: [{ label: page.name, original_url: r.original_url, new_url: page.pairs[0].new_url.split('?')[0] }] }
    return evaluate(target, 'page', 1, [], 'This is a final check after shared changes: score it as it stands.', 'Shared fixes')
      .then((evaluation) => evaluation && { key: r.key, name: r.name, before: r.score, after: evaluation.score, summary: evaluation.summary })
  }))
  for (const check of checked.filter(Boolean)) {
    rechecks.push(check)
    const result = results.find((r) => r.key === check.key)
    result.final_score = check.after
    result.passed = result.passed || check.after >= PASS
  }
}

// ---------------------------------------------------------------------------
// Gaps: one register for the site.
// ---------------------------------------------------------------------------

phase('Gaps')
const allGaps = [siteWide, sharedResult, ...results].filter(Boolean).flatMap((r) => (r.gaps || []).map((gap) => ({ ...gap, page: r.name })))
let register = { entries: [], markdown_file: '', json_file: '' }
if (allGaps.length) {
  register = (await retry(() => agent(`You keep the GAP ANALYSIS REGISTER for the migration of ${site.name} (site id ${site.id}, original ${site.source_url}) onto Nurtur Websites. Refinement loops reported these gaps, page by page:
${brief(allGaps)}

Merge the ones that are the same underlying gap, across pages, into one entry listing every page it affects. Number them GAP-001 onwards, most severe first. Then write the register twice, with the Write tool:
- ${WORK}/gap-register.md: a heading with the site's name and id; then a table (ID, title, category, severity, pages) and, below it, a section per entry with its description, the evidence, what was tried, and the suggested development.
- ${WORK}/gap-register.json: the entries as a JSON array.
Return the entries and both paths.`, { label: 'register', phase: 'Gaps', schema: REGISTER_SCHEMA }), 'register')) || register
}

// ---------------------------------------------------------------------------
// Report.
// ---------------------------------------------------------------------------

phase('Report')
const summary = {
  site: { id: site.id, name: site.name, preview_url: site.preview_url, admin_url: site.admin_url, source_url: site.source_url },
  pass_score: PASS,
  site_wide: siteWide,
  shared_fixes: sharedResult,
  pages: results,
  rechecks,
  unmatched_original: plan.unmatched_original,
  skipped: plan.skipped,
  gap_register: register,
}
const report = await agent(`Write the refinement report for ${site.name} (site id ${site.id}) to ${WORK}/report.md with the Write tool, for the person who started it and their team. From these results:
${brief(summary)}

Include: a one-paragraph summary (how many pages passed the ${PASS} mark, the average score before and after); a table of pages (page, original address, score before, score after, passed, rounds, why it stopped if it didn't pass, draft published or discarded); the site-wide and shared fixes passes; the original pages not compared and those skipped, with why; the designs made; and the gap register's entries in brief, pointing to ${register.markdown_file || 'the register'}. Plain, factual, no padding. Return the report's text.`, { label: 'report', phase: 'Report', ...LIGHT })

return { ...summary, report_file: `${WORK}/report.md`, report }
