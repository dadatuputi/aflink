import path from 'path';
import pug from 'pug'
import fs from 'fs'
import { execFileSync } from 'child_process'
import process from 'process'
import { RETIRE_DAYS } from './scripts/link-status.js'
import { readLinkFiles, assembleLinks, publishedLinks } from './scripts/assemble-links.js'
import { addCsp, OURS } from './scripts/csp.js'
import { changeLog, groupChanges } from './scripts/change-log.js'
import { mergeUsage } from './scripts/merge-usage.js'
import { ACCESS, VIEWS, buildHome } from './scripts/home-view.js'

const environment = process.env.NODE_ENV;
console.log("Node environment is: " + environment)
let locals = null;
if (environment === 'production') {
    locals = {
        baseURL: "https://aflink.us",
        suggestedURL: "https://api.aflink.us/search/{searchTerms}",
        osddShortName: "aflink",
    }
} else {
    locals = {
        baseURL: "http://localhost:4000",
        suggestedURL: "http://localhost:8787/search/{searchTerms}",
        osddShortName: "aflink-dev",
    }
}
// A beta build lists the proposed links, takes suggestions, reports and search
// signals on its own address, and leaves out Google Analytics
const beta = !!process.env.AFLINK_BETA;
if (beta) {
    const baseURL = process.env.BASE_URL || "http://localhost:8787";
    locals = { baseURL, suggestedURL: `${baseURL}/search/{searchTerms}`, osddShortName: "aflink-beta" }
}
// Cloudflare's test key, which always passes, unless the build is given a real one
const turnstileKey = process.env.TURNSTILE_SITE_KEY || "1x00000000000000000000AA";
// Turns on WebMCP (src/designs/webmcp.js) in Chrome's trial, for this address
// only: https://developer.chrome.com/origintrials/#/register_trial/4163014905550602241
const webmcpToken = process.env.WEBMCP_TOKEN;
// The beta's redesign, with every page under its root
const DESIGNS = [
    { id: 'tasks', name: 'By task', root: '/' },
];
const PAGE_LINK = /href="\/((?:access|analytics|changes|mcp|overrides|suggest|tutorial)\b[^"]*|[?#][^"]*)?"(?! data-switch)/g;
const NEW_DAYS = 45;       // how long the "New" filter keeps a link
const CHANGES_DAYS = 365;  // how far back /changes goes
const daysAgo = days => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

// How the page shows dates: 16 November 2026
const formatDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format;
const formatDay = seconds => formatDate(new Date(seconds * 1000));

// When a file last changed, from git, in seconds; 0 if git doesn't know it
const fileStamp = file => Number(execFileSync('git', ['log', '-1', '--follow', '--format=%at', '--', file], { encoding: 'utf8' }));

// The last commit that brought links in from the portal; other commits edit the file too
const importStamp = file => Number(execFileSync('git', ['log', '-1', '-i', '-E', '--grep=^Portal-Source:|^Portal sync from |^Updated AF Links from issue', '--format=%at', '--', file], { encoding: 'utf8' })) || fileStamp(file);

(async () => {
    try {
        const srcDir = path.resolve(process.cwd(), 'src');

        // create docs dir for output
        const outputDir = process.env.DOCS_DIR;
        fs.mkdirSync(outputDir, { recursive: true });

        // Build links
        // combine links from the USAF and our own links
        const linksDir = path.resolve(srcDir, 'links')
        const linksAfPath = path.resolve(linksDir, 'links_af.json')
        const linksOtherPath = path.resolve(linksDir, 'links_other.json')
        const linksOverridePath = path.resolve(linksDir, 'links_override.json')

        const linksUnofficialPath = path.resolve(linksDir, 'links_unofficial.json')

        const files = readLinkFiles(linksDir);
        // The workflows append new links, so the raw (pre-sort) last element
        // names each file's most recent addition — used for the sync tooltip.
        // An in-place edit bumps the file date but keeps the last-added name;
        // close enough for a tooltip.
        const lastOtherAdd = files.other.OTHER.length ? files.other.OTHER[files.other.OTHER.length - 1].title : null;
        const lastUnofficialAdd = files.unofficial.UNOFFICIAL.length ? files.unofficial.UNOFFICIAL[files.unofficial.UNOFFICIAL.length - 1].title : null;
        const newestOverride = files.overrides.reduce((a, b) => (!a || b.timestamp > a.timestamp) ? b : a, null);

        // Overrides, OTHER links, the unofficial section, retirement and
        // descriptions: scripts/assemble-links.js, shared with the search
        // worker's build so the two lists cannot drift. Unofficial links stay
        // out of the official links object so the override/delete workflows
        // never walk them.
        const today = new Date().toISOString().slice(0, 10);
        const assembled = assembleLinks(files, {
            today,
            formatDay: formatDate,
            log: console.log,
        });
        let links = assembled.links;
        const links_unofficial = assembled.unofficial;
        const overrideEvents = assembled.overrideEvents;
        const override_count = assembled.overrideCount;
        console.log(`Retired ${assembled.retiredCount} links past ${RETIRE_DAYS} days`)

        const links_length = Object.values(links).reduce((sum, category) => sum + category.length, 0);
        console.log(`Combined ${links_length} links with ${override_count}/${files.overrides.length} overrides applied`)


        // The last change to the AF Portal links and to a community link, each
        // with its UTC time in the tooltip.
        let overrideTargetName = newestOverride ? newestOverride.match : null;
        if (newestOverride) {
            for (const items of Object.values(links)) {
                const hit = items.find(l => l.contentId === newestOverride.match);
                if (hit) {
                    overrideTargetName = hit.isDeleted ? (hit.originalTitle || hit.title) : hit.title;
                    break;
                }
            }
        }
        const afSyncStamp = fileStamp(linksAfPath);
        const lastUpdate = [
            { stamp: fileStamp(linksOtherPath), name: lastOtherAdd },
            { stamp: fileStamp(linksUnofficialPath), name: lastUnofficialAdd },
            { stamp: newestOverride ? Math.floor(newestOverride.timestamp) : 0, name: overrideTargetName },
        ].filter(c => c.stamp && c.name).sort((a, b) => b.stamp - a.stamp)[0];
        const utcStamp = s => new Date(s * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
        // The visible date is when a sync last changed the AF Portal links;
        // community link changes, possibly newer, live in the tooltip
        const sync_display = formatDay(afSyncStamp);
        const sync_tooltip = `AF Portal links last changed: ${utcStamp(afSyncStamp)}`
            + (lastUpdate ? `\nLast link update: ${lastUpdate.name} — ${utcStamp(lastUpdate.stamp)}` : '');

        // Get links last modified date
        const dateFiles = [linksAfPath, linksOtherPath];
        if (override_count > 0) {
            dateFiles.push(linksOverridePath);
        }
        const date = formatDay(Math.max(...dateFiles.map(fileStamp)));
        console.log(`Latest update: ${date}`)


        // Write links to JSON for publishing: the search worker's view of the
        // site (its build assembles the same list; see search_worker/README.md)
        const links_published = publishedLinks({ links, unofficial: links_unofficial }, {
            generated: new Date().toISOString(),
            lastModified: date,
            overridesApplied: override_count,
        });

        // reformat links to an array, e.g.
        //[ { name: "ACQUISITION", links: [..]}, {...}, ...]
        links = links_published.links;

        fs.writeFileSync(path.resolve(outputDir, "links.json"), JSON.stringify(links_published, null, 2));
        console.log(`Wrote links.json`);


        // Add correction url to each link (official and unofficial)
        const githubIssueBase = "https://github.com/dadatuputi/aflink/issues/new"
        const addIssueUrls = link => {
            if (beta) {
                const form = kind => '/suggest/?' + new URLSearchParams({ kind, match: link.contentId, current: link.title });
                link.correction = form('correct');
                link.deletion = form('remove');
                return;
            }
            // GitHub's issue form locks any field prefilled via query param to
            // that value — user edits revert on the form's next re-render.
            // new_title/new_url must start empty so edits stick; the current
            // values go in the reference-only current_* fields instead, where
            // the lock is harmless.
            const correction = new URL(githubIssueBase);
            correction.searchParams.append('template', '02_link_override.yaml');
            correction.searchParams.append('title', `[MODIFY]: ${link.title}`);
            correction.searchParams.append('match', link.contentId);
            correction.searchParams.append('current_title', link.title);
            correction.searchParams.append('current_url', link.link);
            if (link.summary) correction.searchParams.append('current_summary', link.summary);
            correction.searchParams.append('current_mil_only', link.milOnly ? 'Yes' : 'No');
            link.correction = correction.toString();

            const deletion = new URL(githubIssueBase);
            deletion.searchParams.append('template', '03_link_delete.yaml');
            deletion.searchParams.append('title', `[DELETE]: ${link.title}`);
            deletion.searchParams.append('match', link.contentId);
            deletion.searchParams.append('current_title', link.title);
            deletion.searchParams.append('current_url', link.link);
            link.deletion = deletion.toString();
        };
        // Links added lately, for the "New" filter
        const isListed = l => !l.isDeleted;
        const everyLink = [...links.flatMap(c => c.links), ...links_unofficial].filter(isListed);
        const changes = changeLog(overrideEvents, { since: daysAgo(CHANGES_DAYS), listed: new Set(everyLink.map(l => l.title)) });
        const newSince = daysAgo(NEW_DAYS);
        const added = new Set(changes.filter(e => e.kind === 'added' && e.date >= newSince).map(e => e.id));
        for (const link of everyLink) link.isNew = added.has(link.contentId) || link.contentId.startsWith('proposed-');

        links.forEach(category => category.links.forEach(addIssueUrls));
        links_unofficial.forEach(addIssueUrls);


        let options = {}
        options.ours = OURS
        options.beta = beta
        options.siteDescription = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'))).description

        const builtNow = Math.floor(Date.now() / 1000);
        const importedAt = importStamp(linksAfPath);
        options.built = { day: formatDay(builtNow), utc: utcStamp(builtNow) }
        options.imported = { day: formatDay(importedAt), utc: utcStamp(importedAt) }

        options.hasAnalytics = fs.existsSync(path.resolve(srcDir, 'analytics.json'))

        // write homepage
        // Announcements active at build time. start/end are optional; no end
        // means permanent. The nightly analytics build doubles as the clock
        // that brings date-windowed announcements up and takes them down.
        const announcementsPath = path.resolve(srcDir, 'announcements.json')
        const buildNow = Date.now()
        const announcements = beta ? [{
            title: 'Beta.',
            body: 'This is a test version. The regular site is aflink.us.',
            link: 'https://aflink.us/'
        }] : (fs.existsSync(announcementsPath)
            ? JSON.parse(fs.readFileSync(announcementsPath))
            : []).filter(a =>
                (!a.start || new Date(a.start).getTime() <= buildNow) &&
                (!a.end || buildNow <= new Date(a.end).getTime()));

        // Analytics data exists only after the nightly workflow's first commit;
        // until then the page and its footer link are simply omitted.
        const analyticsPath = path.resolve(srcDir, 'analytics.json')
        const analytics = fs.existsSync(analyticsPath)
            ? JSON.parse(fs.readFileSync(analyticsPath))
            : null;

        const pageHome = pug.renderFile(path.resolve(srcDir, "index.pug"), {
            ...options,
            links,
            unofficial: links_unofficial,
            date,
            sync_display,
            sync_tooltip,
            hasAnalytics: !!analytics,
            announcements,
        })
        const homeDir = path.resolve(outputDir, beta ? "old" : "")
        fs.mkdirSync(homeDir, { recursive: true });
        fs.writeFileSync(path.resolve(homeDir, "index.html"), addCsp(pageHome))
        console.log("Wrote homepage")

        // the tutorial's screenshots
        const imgDir = path.resolve(srcDir, "includes/img")
        // A PNG's width and height, from its header
        const imageSize = file => {
            const png = fs.readFileSync(path.resolve(imgDir, file))
            return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) }
        }
        fs.cpSync(imgDir, path.resolve(outputDir, "img"), { recursive: true })
        console.log("Wrote tutorial images")

        // A beta writes each page in the redesign
        const bootstrapCss = fs.readFileSync(path.resolve(process.cwd(), 'node_modules/bootstrap/dist/css/bootstrap.min.css'), 'utf8').replace(/\/\*#.*?\*\//, '');
        const css = name => fs.readFileSync(path.resolve(srcDir, 'designs', name + '.css'), 'utf8');
        const writePage = (name, template, locals = {}, csp) => {
            for (const design of beta ? DESIGNS : [null]) {
                const dir = path.resolve(outputDir, design ? design.root.slice(1) : '', name)
                const file = path.resolve(dir, "index.html")
                fs.mkdirSync(dir, { recursive: true });
                const look = design && {
                    design,
                    designCss: [bootstrapCss, css('base'), css(name ? 'pages' : 'home'), css(design.id)].join('\n'),
                }
                const html = pug.renderFile(path.resolve(srcDir, template), { ...options, ...look, ...locals })
                fs.writeFileSync(file, addCsp(design ? html.replace(PAGE_LINK, `href="${design.root}$1"`) : html, { ...csp, forms: Boolean(design && beta) }))
            }
            console.log(`Wrote ${name || 'home'} page`)
        }

        // Each server's place on /mcp, which the homepage's search points to
        const directory = JSON.parse(fs.readFileSync(path.resolve(srcDir, "mcp_servers.json")));
        for (const server of directory.servers) server.id = 's-' + server.name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join('-');
        if (beta) {
            const read = file => JSON.parse(fs.readFileSync(path.resolve(srcDir, 'designs', file)));
            const home = buildHome({ categories: links, unofficial: links_unofficial, groups: read('groups.json'), tasks: read('tasks.json') });
            writePage("", "designs/home.pug", { home, directory, ACCESS, VIEWS, sync_display, sync_tooltip, turnstileKey, webmcpToken }, { turnstile: true })
        }
        writePage("tutorial", "tutorial.pug", { ...locals, imageSize })

        // write the change log, its feed, and a pointer from its old address
        const changeGroups = groupChanges(changes);
        const day = date => formatDate(new Date(date + 'T00:00:00Z'));
        writePage("changes", "changes.pug", { changeGroups, day })
        writePage("overrides", "overrides.pug")
        fs.writeFileSync(path.resolve(outputDir, "changes.xml"), pug.renderFile(path.resolve(srcDir, "changes.xml.pug"), { ...options, ...locals, changeGroups, day }))

        writePage("access", "access.pug")
        writePage("mcp-servers", "mcp-servers.pug")
        writePage("mcp", "mcp.pug", { directory, day, turnstileKey }, { turnstile: beta })
        if (beta) writePage("suggest", "suggest.pug", { turnstileKey }, { turnstile: true })

        // write analytics page (only when the nightly pull has produced data)
        if (analytics) {
            const titles = [...Object.values(links).flatMap(c => c.links), ...links_published.unofficial].map(l => l.title);
            for (const range of Object.values(analytics.ranges)) {
                range.topLinks = mergeUsage(range.topLinks, title => titles.filter(t => t === title).length)
            }
            writePage("analytics", "analytics.pug", {
                analytics,
                analytics_date: formatDate(new Date(analytics.generated)),
                analytics_utc: new Date(analytics.generated).toISOString().replace('T', ' ').slice(0, 16) + ' UTC',
            })
        }

        // write osdd.xml
        const osdd = pug.renderFile(path.resolve(srcDir, "osdd.xml.pug"), { ...options, ...locals })
        fs.writeFileSync(path.resolve(outputDir, "osdd.xml"), osdd)
        console.log("Wrote osdd")

        // A beta keeps search engines out of every file, not only its pages. The
        // homepage is one file whatever is searched, so browsers keep one copy.
        if (beta) fs.writeFileSync(path.resolve(outputDir, "_headers"), `/*
  X-Robots-Tag: noindex
/
  No-Vary-Search: params=("q" "in" "view")
`)

        // copy static dir recursively
        const staticDestDir = path.resolve(outputDir, "static");
        const staticSrcDir = path.resolve(srcDir, "static");
        fs.cpSync(staticSrcDir, staticDestDir, { recursive: true })
        console.log("Wrote static directory")

        // copy the favicons and the manifest's icons
        for (const file of fs.readdirSync(srcDir).filter(f => /^(favicon|icon-)/.test(f))) {
            fs.cpSync(path.resolve(srcDir, file), path.resolve(outputDir, file))
        }
        console.log("Wrote icons")

        // PWA: the manifest and service worker go in the site root
        fs.cpSync(path.resolve(srcDir, "manifest.json"), path.resolve(outputDir, "manifest.json"))
        fs.cpSync(path.resolve(srcDir, "sw.js"), path.resolve(outputDir, "sw.js"))
        // Served as-is: /.well-known/ (the MCP Registry's proof that aflink.us
        // publishes us.aflink/*)
        const wellKnown = path.resolve(srcDir, ".well-known")
        if (fs.existsSync(wellKnown)) {
            fs.cpSync(wellKnown, path.resolve(outputDir, ".well-known"), { recursive: true })
            console.log("Wrote .well-known")
        }
        console.log("Wrote PWA assets")


        console.log("Done writing updated data.")
    } catch (e) {
        console.error(e)
        process.exit(1)
    }
})()

