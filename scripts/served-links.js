// The link set as the site serves it, for the audit scripts: AF portal links
// with overrides applied newest-last (so the newest wins) and deletions
// dropped, then the community OTHER links, then optionally the unofficial
// list. Relative portal links are made absolute and each entry gets its
// parsed host ('(unparseable URL)' when the URL does not parse).
import fs from 'fs';
import path from 'path';
import { absoluteUrl } from './link-status.js';

const read = (dir, name) => JSON.parse(fs.readFileSync(path.join(dir, name)));

// Whether the site treats a host as official without a warning
export function isTrusted(host) {
    return /\.(mil|gov|edu)$/.test(host) || read('src/links', 'links_trust_allow.json').allowed.some(a => a.host === host);
}

// A portal link as its overrides leave it: { title, link, deleted }
export function withOverrides({ title, link, contentId }, overrides) {
    const now = { title, link, deleted: false };
    for (const o of overrides.filter(o => o.match === contentId).sort((a, b) => a.timestamp - b.timestamp)) {
        now.deleted = !o.title && !o.link; // a later override restores a deleted link
        if (o.title) now.title = o.title;
        if (o.link) now.link = o.link;
    }
    return now;
}

export function servedLinks({ dir = 'src/links', unofficial = false } = {}) {
    const af = read(dir, 'links_af.json').afpCategorizedLinksDto.links;
    const other = read(dir, 'links_other.json').OTHER;
    const overrides = read(dir, 'links_override.json');

    return [
        ...Object.values(af).flat().map(l => withOverrides(l, overrides)).filter(l => !l.deleted),
        ...other,
        ...(unofficial ? read(dir, 'links_unofficial.json').UNOFFICIAL : []),
    ].map(l => withHost(l.title, absoluteUrl(l.link)));
}

export function withHost(title, url) {
    let host;
    try {
        host = new URL(url).hostname;
    } catch {
        host = '(unparseable URL)';
    }
    return { title, url, host };
}
