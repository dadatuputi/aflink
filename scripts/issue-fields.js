// Read fields out of a GitHub issue form body.
// Usage: BODY=... node scripts/issue-fields.js name="Form label" ...
//
// Each field is the first non-blank line after its "### <label>" header,
// trimmed; a blank optional field arrives as "_No response_" and reads as
// empty. The values become step outputs.
import fs from 'fs';

// Its message is fit to show on the issue
export class RequestError extends Error {}

const headers = (body, label) => {
    const lines = body.split(/\r?\n/);
    return { lines, at: lines.flatMap((l, i) => l.trim() === `### ${label}` ? [i] : []) };
};

// A header given twice, or hidden in an HTML comment, could make the request
// read one way on the issue and another way here, so it is refused
export function issueField(body, label) {
    body = String(body || '');
    const { lines, at } = headers(body, label);
    if (at.length > 1) throw new RequestError(`the form's "${label}" field appears more than once`);
    if (headers(body.replace(/<!--[\s\S]*?(?:-->|$)/g, ''), label).at.length !== at.length) {
        throw new RequestError(`the form's "${label}" field is inside a hidden comment`);
    }
    const value = at.length ? (lines.slice(at[0] + 1).find(l => l.trim()) || '').trim() : '';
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
