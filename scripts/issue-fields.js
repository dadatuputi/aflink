// Read fields out of a GitHub issue form body.
// Usage: BODY=... node scripts/issue-fields.js name="Form label" ...
//
// Each field is the first non-blank line after its "### <label>" header,
// trimmed; a blank optional field arrives as "_No response_" and reads as
// empty. The values become step outputs.
import fs from 'fs';

export function issueField(body, label) {
    const lines = String(body || '').split(/\r?\n/);
    const i = lines.findIndex(l => l.startsWith(`### ${label}`));
    const value = i < 0 ? '' : (lines.slice(i + 1).find(l => l.trim()) || '').trim();
    // Straight into the next header: the field was left blank
    return value === '_No response_' || value.startsWith('### ') ? '' : value;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
    let text = '';
    for (const spec of process.argv.slice(2)) {
        const at = spec.indexOf('=');
        const name = spec.slice(0, at);
        // Heredoc form with a random end marker: safe for any value
        const marker = crypto.randomUUID();
        text += `${name}<<${marker}\n${issueField(process.env.BODY, spec.slice(at + 1))}\n${marker}\n`;
    }
    fs.appendFileSync(process.env.GITHUB_OUTPUT, text);
}
