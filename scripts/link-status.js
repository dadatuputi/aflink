// Lifecycle of a link the portal no longer lists, or whose domain is gone.
//   deprecatedSince — the sync found no portal page that lists it any more
//                     (stored on the link by scripts/af-merge.js). The link
//                     stays, looking like any other; its details dialog says
//                     when the portal dropped it. Many such links still work
//                     and are still wanted. It leaves only when its domain dies
//                     or someone asks for its removal.
//   dead since      — its domain stopped existing in public DNS for STRIKES
//                     weekly runs (link_health.json, scripts/check-domains.js).
//                     The link is muted from then on and retired RETIRE_DAYS
//                     later, unless the domain comes back (and, outside
//                     .mil and .gov, a person clears it).
export const RETIRE_DAYS = 180;
export const STRIKES = 3;

const AF_BASE = 'https://www.my.af.mil';
const DAY_MS = 24 * 60 * 60 * 1000;

// Whole days from date a to date b, both YYYY-MM-DD
export const daysBetween = (a, b) => Math.floor((new Date(b) - new Date(a)) / DAY_MS);

// Portal links can be relative to the portal; everything else takes them absolute
export const absoluteUrl = url => (url.startsWith('/') ? AF_BASE + url : url);

// The one place a link's host is parsed; null when the URL does not parse
export const hostOf = link => {
    try {
        return new URL(absoluteUrl(link.link)).hostname.toLowerCase();
    } catch {
        return null;
    }
};

// The date a link's domain was first seen gone, once it has STRIKES strikes
export const deadSince = (link, health) => {
    const h = health?.[hostOf(link)];
    return h && h.strikes >= STRIKES ? h.failingSince : null;
};

// { dead, retired, note } for a link as of `today` (YYYY-MM-DD): dead mutes
// the link, retired drops it, and the note, its date written by formatDay
// (Date => string), goes in the details dialog
export function linkStatus(link, today, health = {}, formatDay = d => d.toISOString().slice(0, 10)) {
    const dead = deadSince(link, health);
    const day = date => formatDay(new Date(date + 'T00:00:00Z'));
    return {
        dead: !!dead,
        retired: !!dead && daysBetween(dead, today) > RETIRE_DAYS,
        note: dead
            ? `Domain has not existed since ${day(dead)}`
            : link.deprecatedSince ? `Removed from the AF Portal since ${day(link.deprecatedSince)}` : null,
    };
}
