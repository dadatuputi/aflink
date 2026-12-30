# [aflink.us](https://aflink.us)

[![Searching aflink and toggling the dark theme](.github/demo.gif)](https://aflink.us)

---

## Changelog

- **Dec 2026**
    - 🌐 "DoD-wide only" switch, and filters for Guard & Reserve, civilian, Space Force, no-CAC and new links
    - ☆ Pin links to the top of the page; pins and recent links stay in your browser
    - 🗣️ Search knows everyday words: "pt test", "sgli" and "travel voucher" find the right site
    - 🔑 [Can't open a site?](https://aflink.us/access/) covers certificates, DNS, browsers and CAC sign-in
    - 🗓️ [What changed](https://aflink.us/changes/) lists every link added, changed or removed, with a feed; it replaces the overrides page
    - 🤖 [MCP servers](https://aflink.us/mcp-servers/) for service members, veterans and defense business
    - ♿ Accessibility and phone fixes: result counts are announced to screen readers, every category is a heading, icons and screenshots are described, text contrast and keyboard focus meet WCAG AA, and the tutorial fits a phone
    - 📅 The date beside "Official Links" now reads "Changed" instead of "Synced", which is what it always showed
    - 🪶 Lighter pages: jQuery and Bootstrap's script are gone; dialogs are the browser's own
    - 🔒 A content security policy on every page: only aflink's own scripts and Google Analytics can run
    - 🔎 Every link request gets a check on its issue that shows exactly what it will change; approving applies only what was shown
    - 📱 The phone menu closes when you pick a section, and typing in the search box is faster on slow phones
    - ⌨️ Chrome's address bar lists as many aflink suggestions as it has room for, instead of three at most, with your search words in bold
- **Nov 2026**
    - 🖥️ Links that open only from a government network carry a "mil" monitor icon with an explanation on hover or tap, in place of the old "(.mil only)" title text; search "mil only" to list them, and mark or unmark a link from the edit form
    - 🎯 Ranked search: best match first, each result tagged with its category; address-bar suggestions use the same order
    - 🤖 Public, read-only [MCP server](search_worker/README.md#mcp-server-post-mcp): AI agents can search aflink's links with the site's own search rules at `api.aflink.us/mcp` (`us.aflink/search` in the MCP Registry, no login needed), discoverable from `aflink.us/.well-known/ai-catalog.json`
- **Oct 2026** — 🛡️ Weekly malware & phishing scan of every link outside .mil/.gov, unofficial links included (Google Safe Browsing + VirusTotal); link requests get a ✅ safe / ⚠️ unsafe verdict on the issue as soon as they're opened
- **Aug 2026** — ⌨️ Address-bar suggestions rebuilt on the page's own search rules: unofficial links are suggested, deleted ones no longer are, and picking a suggestion opens that exact link
- **Aug 2026** — ✈️ **Heraldry redesign**: new color scheme in the official USAF service colors — Ultramarine Blue & Air Force Yellow — across light and dark themes
- **Aug 2026** — 🌙 Dark mode, with a light/dark/auto toggle in the navbar; link trust checking on every submission
- **Aug 2026** — 📊 [Usage page](https://aflink.us/analytics) with 30-day/90-day/1-year stats; installable PWA with offline support; announcements; search now matches category names
- **Aug 2026** — 🔗 Unofficial section for community-curated third-party tools, with the same request/override workflows as official links
- **Dec 2025** — 🆔 Stable content IDs for every link, so overrides and deletions survive AF portal sync churn
- **Jul 2025** — ⌨️ Search autocomplete worker; `links.json` published with each build
- **Jun 2025** — 📝 Link override & deletion via GitHub issue forms — hover any link for the 📝/🗑️ icons; [overrides page](https://aflink.us/overrides) lists every change
- **Nov 2023** — 🔄 Automated weekly sync of links from the AF portal
- **Jul 2023** — 🪟 Transition modal when following a link
- **May 2023** — 🔍 Address-bar search suggestions (OpenSearch autocomplete)
- **Jan 2023** — 🤖 Links added automatically from approved GitHub issues
- **Jan 2022** — 🎨 Link categories & the OCP earth-tone theme; link request issue templates
- **May 2021** — ⚡ Tab-to-search from the browser address bar (`?q=` URLs), Enter opens the first result, autofocused search
- **Apr 2021** — 🚀 Initial launch: static mirror of the USAF portal quick links, rebuilt automatically via GitHub Actions

---

An accessible & simple page to find USAF links without needing to mess with the portal. 

Built using PUG templating, Github actions, and node. 

> _Saved XXXk Airmen over XXk hours by eliminating USAF portal logins! Promote now!_

# Link Requests

You may submit different link requests, all of which require a free GitHub account:

1. Add an `OTHER` link: 
    - [fill out this Github issue form](https://github.com/dadatuputi/aflink/issues/new?template=01_link_add.yaml)
    - When approved, this will add a link to the `OTHER` category
2. Override an existing link
    - Click the `📝` icon when hovering over any link, official or unofficial (on a phone, tap the link's "…" first)
    - This will open a new issue with the details needed to match to the link
    - Fill in what should change: the title, URL or summary, or whether the link opens only on a .mil network. Blank fields stay as they are, and a request that changes nothing is turned down
    - When approved, an AF Portal link gets an override and a community link is edited directly
3. Delete an existing link
    - Click the `🗑️` icon when hovering over any link, official or unofficial (on a phone, tap the link's "…" first)
    - This will open a new issue with the details needed to match to the link
    - When approved, an AF Portal link is hidden by an override and a community link is removed from its list
