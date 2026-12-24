// Pull anonymized usage stats from the GA4 Data API and write src/analytics.json.
//
// Requires env vars:
//   GA4_TOKEN        - OAuth access token that may read the property
//   GA4_PROPERTY_ID  - numeric GA4 property id
//
// Output shape:
//   daily:  365 days of {date, users, weekUsers, pageviews} for the trend
//           chart; weekUsers counts the 7 days ending on that date
//   ranges: per preset (30/90/365 days) totals, top links, and category
//           breakdown from link_click events, counting only links the site
//           has or had (scripts/link-history.js, from the full git history)
//
// Visitor counts can't be added up: someone who comes on ten days is in ten
// daily counts. Each period shown gets its own count from GA4.
import fs from 'fs';
import { countClicks, linkNames, linkVersions } from './link-history.js';

const { GA4_TOKEN: token, GA4_PROPERTY_ID: property } = process.env;
if (!token || !property) {
    console.error('GA4_TOKEN and GA4_PROPERTY_ID must be set');
    process.exit(1);
}

const RANGES = [30, 90, 365];
// The most rows runReport returns, so made-up ones cannot crowd out real ones
const MAX_ROWS = 250_000;
const names = linkNames(linkVersions());

// Google's APIs answer the odd request with a 5xx or 429 ("please try again in
// 30 seconds"), sometimes after hanging for a minute. Retry those, and network
// errors and timeouts, with backoff; anything else (a 400 or 403) fails at once.
const RETRY_DELAYS_MS = [10_000, 30_000, 60_000];
const REQUEST_TIMEOUT_MS = 90_000;
const retryable = status => status === 429 || status >= 500;

async function fetchWithRetry(label, url, options) {
    for (let attempt = 0; ; attempt++) {
        let reason;
        try {
            const res = await fetch(url, { ...options, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
            if (res.ok || !retryable(res.status) || attempt >= RETRY_DELAYS_MS.length) return res;
            reason = `HTTP ${res.status}`;
            await res.body?.cancel();
        } catch (e) {
            if (attempt >= RETRY_DELAYS_MS.length) throw new Error(`${label} failed: ${e.message}`);
            reason = e.name === 'TimeoutError' ? `no answer in ${REQUEST_TIMEOUT_MS / 1000}s` : e.message;
        }
        const delay = RETRY_DELAYS_MS[attempt];
        console.log(`⚠️  ${label}: ${reason}, retrying in ${delay / 1000}s (attempt ${attempt + 2} of ${RETRY_DELAYS_MS.length + 1})`);
        await new Promise(r => setTimeout(r, delay));
    }
}

async function runReport(body) {
    const res = await fetchWithRetry(
        'runReport',
        `https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`,
        {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        }
    );
    if (!res.ok) throw Object.assign(new Error(`runReport failed: ${res.status} ${await res.text()}`), { status: res.status });
    return res.json();
}

const linkClickFilter = {
    filter: { fieldName: 'eventName', stringFilter: { value: 'link_click' } },
};

// Daily visitors and pageviews for the full year
const dailyReport = await runReport({
    dateRanges: [{ startDate: '365daysAgo', endDate: 'today' }],
    dimensions: [{ name: 'date' }],
    metrics: [{ name: 'activeUsers' }, { name: 'active7DayUsers' }, { name: 'screenPageViews' }],
    orderBys: [{ dimension: { dimensionName: 'date' } }],
    limit: 400,
});
console.log(`✅ daily report: ${dailyReport.rows?.length ?? 0} rows`);

const daily = (dailyReport.rows ?? []).map(r => ({
    date: r.dimensionValues[0].value,
    users: Number(r.metricValues[0].value),
    weekUsers: Number(r.metricValues[1].value),
    pageviews: Number(r.metricValues[2].value),
}));

// Per-preset link_click reports. Tolerate missing custom dimensions so the
// pull works before they are registered / collecting.
const ranges = {};
for (const days of RANGES) {
    const dateRanges = [{ startDate: `${days - 1}daysAgo`, endDate: 'today' }];   // today is one of the days
    const visitors = await runReport({ dateRanges, metrics: [{ name: 'activeUsers' }] });
    let clicks = { topLinks: [], categories: [] };
    try {
        const links = await runReport({
            dateRanges,
            dimensions: [{ name: 'customEvent:link_title' }, { name: 'customEvent:link_category' }],
            metrics: [{ name: 'eventCount' }],
            dimensionFilter: linkClickFilter,
            orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }],
            limit: MAX_ROWS,
        });
        clicks = countClicks((links.rows ?? []).map(r => ({
            title: r.dimensionValues[0].value,
            category: r.dimensionValues[1].value,
            clicks: Number(r.metricValues[0].value),
        })), names);
        console.log(`✅ link_click report (${days}d): ${links.rows?.length ?? 0} rows, ${clicks.topLinks.length} for links the site has had`);
    } catch (e) {
        // 400 is an unregistered dimension; anything else would write zeros
        // over good numbers
        if (e.status !== 400) throw e;
        console.log(`⚠️  link_click reports unavailable for ${days}d (custom dimensions not registered yet?): ${e.message}`);
    }

    const window = daily.slice(-days);
    ranges[days] = {
        totals: {
            uniqueUsers: Number(visitors.rows?.[0]?.metricValues[0].value ?? 0),
            pageviews: window.reduce((s, d) => s + d.pageviews, 0),
            linkClicks: clicks.categories.reduce((s, c) => s + c.clicks, 0),
        },
        topLinks: clicks.topLinks.slice(0, 25),
        categories: clicks.categories.slice(0, 30),
    };
}

const analytics = { generated: new Date().toISOString(), daily, ranges };
fs.writeFileSync('src/analytics.json', JSON.stringify(analytics, null, 2) + '\n');
console.log(`✅ wrote src/analytics.json — ${daily.length} daily rows, ` +
    RANGES.map(d => `${d}d: ${ranges[d].totals.uniqueUsers} unique users`).join(', '));
