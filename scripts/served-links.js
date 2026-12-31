// The links the audit scripts check: the ones the site lists, as
// assemble-links.js puts them together, each with its contentId and its parsed host
// ('(unparseable URL)' when the URL does not parse).
import { readLinkFiles, assembleLinks } from './assemble-links.js';
import { absoluteUrl, hostOf } from './link-status.js';

export function servedLinks({ dir = 'src/links', unofficial = false } = {}) {
    // Without link health no link counts as retired. The audits cover those
    // too, because a dead domain that comes back brings its links back.
    const site = assembleLinks({ ...readLinkFiles(dir), health: {} }, {});
    return [...Object.values(site.links).flat().filter(l => !l.isDeleted), ...(unofficial ? site.unofficial : [])]
        .map(l => ({ contentId: l.contentId, ...withHost(l.title, absoluteUrl(l.link)) }));
}

export const withHost = (title, url) => ({ title, url, host: hostOf({ link: url }) ?? '(unparseable URL)' });
