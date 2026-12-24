// Whether an official link may point at a host: .mil, .gov, .edu, or listed in
// links_trust_allow.json.
import fs from 'fs';

export const allowlist = new Set(JSON.parse(fs.readFileSync('src/links/links_trust_allow.json')).allowed.map(a => a.host));
export const trusted = host => /\.(mil|gov|edu)$/.test(host) || allowlist.has(host);
