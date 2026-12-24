// Reputation scan over every served link whose host is outside .mil/.gov:
// contractor, .edu and unofficial hosts alike, allowlisted or not, since an
// allowlisted domain can still lapse or be compromised. Complements
// check-trust.js, which asks whether a host belongs on the list at all; this
// asks whether it is known-bad right now.
//
// Two passes, chosen with --source (default: both, in this order):
//   google      Google Safe Browsing v5 (SAFE_BROWSING_KEY). A few requests
//               cover every URL, so it reports in seconds.
//   virustotal  VirusTotal domain report per host (VT_API_KEY; skipped when
//               unset). Free tier is 4/min and 500/day, so lookups are spaced
//               out and a 429 waits a minute and retries.
// The weekly workflow runs them as separate jobs so a Safe Browsing hit is
// raised without waiting on VirusTotal. SCAN_URL limits the scan to one URL,
// for the submission workflows; it also writes a verdict for that URL (safe,
// unsafe or not checked) to /tmp/reputation_verdict.md.
//
// Output: markdown report on stdout; writes a warning comment body to
// /tmp/reputation_warning.md and appends findings=<n> to $GITHUB_OUTPUT when
// set. A source or host that errors is reported and the rest still scanned;
// the exit is then non-zero, so a broken key is not silent.
import fs from 'fs';
import { fileURLToPath } from 'url';
import { cell, code } from './inert.js';
import { servedLinks, withHost } from './served-links.js';
import { isWebUrl } from './is-web-url.js';

// The API takes 50; fewer keeps the request line short
const SB_BATCH = 20;
const VT_INTERVAL_MS = 15_500;
const VT_RETRY_MS = 61_000;
// A lone engine flagging a domain is routine noise; two agreeing is a signal
export const VT_THRESHOLD = 2;

export const inScope = host => host !== '(unparseable URL)' && !/\.(mil|gov)$/.test(host);

// https://developers.google.com/safe-browsing/reference/rest/v5/urls/search
// The service also checks each URL's parent paths and domains
export async function safeBrowsing(urls, key) {
    const unique = [...new Set(urls)];
    const threats = [];
    for (let i = 0; i < unique.length; i += SB_BATCH) {
        const query = new URLSearchParams([['alt', 'json'], ...unique.slice(i, i + SB_BATCH).map(url => ['urls', url])]);
        const res = await fetch(`https://safebrowsing.googleapis.com/v5/urls:search?${query}`, {
            headers: { 'x-goog-api-key': key },
            signal: AbortSignal.timeout(30_000),
        });
        if (!res.ok) throw new Error(`Safe Browsing: HTTP ${res.status} ${await res.text()}`);
        threats.push(...((await res.json()).threats ?? []));
    }
    return threats;
}

export async function virusTotal(host, key, { retryMs = VT_RETRY_MS } = {}) {
    let res = await vtFetch(host, key);
    if (res.status === 429) {
        console.error(`VirusTotal rate limit on ${host}; retrying in ${retryMs / 1000}s`);
        await sleep(retryMs);
        res = await vtFetch(host, key);
    }
    if (res.status === 404) return null; // never seen by VirusTotal
    if (!res.ok) throw new Error(`VirusTotal ${host}: HTTP ${res.status}`);
    const { malicious = 0, suspicious = 0 } = (await res.json()).data.attributes.last_analysis_stats;
    return { malicious, suspicious };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

function vtFetch(host, key) {
    return fetch(`https://www.virustotal.com/api/v3/domains/${encodeURIComponent(host)}`, {
        headers: { 'x-apikey': key },
        signal: AbortSignal.timeout(30_000),
    });
}

// Safe Browsing threats → one finding per affected link. A threat may name the
// link itself or a parent path or domain of it; one that fits no link is
// reported as it came, never dropped.
export function sbFindings(links, threats) {
    const findings = [];
    for (const threat of threats) {
        const { hostname, pathname, search } = new URL(/^https?:/i.test(threat.url) ? threat.url : `http://${threat.url}`);
        const hit = links.filter(l => {
            const { hostname: host, pathname: path, search: query } = new URL(l.url);
            return (host === hostname || host.endsWith(`.${hostname}`)) && (path + query).startsWith(pathname + search);
        });
        if (!hit.length) hit.push({ title: threat.url, url: threat.url, host: hostname });
        const verdict = threat.threatTypes?.join(', ') || 'listed';
        findings.push(...hit.filter(l => !findings.some(f => f.url === l.url)).map(l => ({ ...l, source: 'Safe Browsing', verdict })));
    }
    return findings;
}

export function vtFlagged(stats) {
    return !!stats && stats.malicious + stats.suspicious >= VT_THRESHOLD;
}

// A ) would end the Markdown link it stands in
const inUrl = text => encodeURIComponent(text).replace(/[()]/g, c => (c === '(' ? '%28' : '%29'));

// Public report pages, so a reader can see the evidence behind a verdict
export const googleReport = url => `https://transparencyreport.google.com/safe-browsing/search?url=${inUrl(url)}`;
export const vtReport = host => `https://www.virustotal.com/gui/domain/${inUrl(host)}`;
const reports = (url, host) => `Reports: [Google Safe Browsing](${googleReport(url)}) · [VirusTotal](${vtReport(host)})`;

// The comment posted on a link request: always says what was concluded
export function verdict({ url, host, findings, sources, incomplete = false }) {
    if (!isWebUrl(url))
        return `⚠️ **Link check: not a valid URL.** ${code(url)} is not a plain http(s) web address, so do not approve it as it is.`;
    if (!inScope(host))
        return `✅ **Link check: official domain.** ${code(host)} is a .mil/.gov host, so no reputation scan is needed.`;
    if (findings.length)
        return `⚠️ **Link check: UNSAFE.** ${code(url)} was flagged (checked with ${sources}):\n\n${table(findings)}\n\n` +
            'Check the site before approving: a flag can be a false positive, or the domain may have changed hands.\n\n' +
            reports(url, host);
    if (incomplete)
        return `❔ **Link check: could not complete.** The reputation services did not all answer, so nobody has cleared ${code(url)}. ` +
            `Check it by hand; the weekly scan tries again.\n\n${reports(url, host)}`;
    return `✅ **Link check: safe.** ${code(url)} has no known malware or phishing listings (${sources}).\n\n${reports(url, host)}`;
}

const table = items =>
    `| Link | Host | Source | Verdict |\n|---|---|---|---|\n${items.map(f =>
        `| ${cell(f.title)} | ${cell(f.host)} | [${f.source}](${f.source === 'VirusTotal' ? vtReport(f.host) : googleReport(f.url)}) | ${f.verdict} |`).join('\n')}`;

async function googlePass(links) {
    const key = process.env.SAFE_BROWSING_KEY;
    if (!key) throw new Error('SAFE_BROWSING_KEY is not set');
    return { findings: links.length ? sbFindings(links, await safeBrowsing(links.map(l => l.url), key)) : [], errors: [] };
}

export async function virusTotalPass(links, { intervalMs = VT_INTERVAL_MS } = {}) {
    const key = process.env.VT_API_KEY;
    if (!key) return null;
    const findings = [], errors = [];
    const hosts = [...new Set(links.map(l => l.host))];
    for (const [i, host] of hosts.entries()) {
        if (i) await sleep(intervalMs);
        let stats;
        try {
            stats = await virusTotal(host, key);
        } catch (e) {
            errors.push(e.message);
            continue;
        }
        if (vtFlagged(stats)) {
            for (const l of links.filter(x => x.host === host))
                findings.push({ ...l, source: 'VirusTotal', verdict: `${stats.malicious} malicious, ${stats.suspicious} suspicious` });
        }
    }
    return { findings, errors };
}

const PASSES = { google: ['Safe Browsing', googlePass], virustotal: ['VirusTotal', virusTotalPass] };

async function main() {
    const arg = process.argv.find(a => a.startsWith('--source='))?.split('=')[1];
    if (arg && !PASSES[arg]) throw new Error(`--source must be one of: ${Object.keys(PASSES).join(', ')}`);
    const only = process.env.SCAN_URL?.trim();

    const served = servedLinks({ unofficial: true });
    // A request issue's URL is not on the site yet; a merged one is, with a title
    const target = only && (served.find(l => l.url === only) ?? withHost(only, only));
    const links = (only ? [target] : served).filter(l => inScope(l.host));
    const hosts = new Set(links.map(l => l.host));

    const findings = [], errors = [];
    const ran = [];
    for (const [name, pass] of arg ? [PASSES[arg]] : Object.values(PASSES)) {
        let found;
        try {
            found = await pass(links);
        } catch (e) {
            errors.push(e.message);
            continue;
        }
        if (found === null) {
            console.error(`${name}: skipped (no API key)`);
            continue;
        }
        ran.push(name);
        findings.push(...found.findings);
        errors.push(...found.errors);
    }

    const sources = ran.join(' + ') || 'no sources';
    console.log(`## Reputation scan: ${links.length} links on ${hosts.size} non-.mil/.gov hosts (${sources})\n`);
    if (findings.length) {
        console.log(`### ⚠️ Flagged (${findings.length})\n\n${table(findings)}\n`);
        fs.writeFileSync('/tmp/reputation_warning.md', [
            '⚠️ **Link reputation warning**',
            '',
            `These link(s) were flagged by ${sources}:`,
            '',
            table(findings),
            '',
            'Check the site before acting: a flag can be a false positive, or the domain may have changed hands.',
            'If the link is bad, correct (📝) or remove (🗑️) it from the site.',
        ].join('\n'));
    } else {
        console.log(errors.length ? 'Nothing flagged in what was checked.\n' : 'Nothing flagged. ✅\n');
    }
    if (errors.length) console.log(`### Not checked (${errors.length})\n\n${errors.map(e => `- ${e}`).join('\n')}\n`);

    if (target) {
        fs.writeFileSync('/tmp/reputation_verdict.md', verdict({ url: only, host: target.host, findings, sources, incomplete: errors.length > 0 }));
    }

    if (process.env.GITHUB_OUTPUT) {
        fs.appendFileSync(process.env.GITHUB_OUTPUT, `findings=${findings.length}\n`);
    }
    console.error(`findings: ${findings.length}`);
    if (errors.length) throw new Error(errors.join('\n'));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    main().catch(err => {
        console.error(err.message);
        process.exit(1);
    });
}
