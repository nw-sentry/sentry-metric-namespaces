#!/usr/bin/env node
/**
 * list-metric-namespaces.js
 *
 * Lists the distinct Application Metric namespaces (series names) in a Sentry
 * organization, together with the number of events sent within each namespace
 * over the lookback window (default: the last 7 days).
 *
 * Application Metrics are EAP trace items addressed by the dataset string
 * "tracemetrics"; each event carries its series name in the reserved attribute
 * `metric.name` (internal `sentry.metric_name`).
 *
 * We enumerate the series names with an aggregated groupby query against the
 * events endpoint:
 *
 *   GET /organizations/{org}/events/?dataset=tracemetrics
 *       &field=metric.name&field=count(metric.name)
 *
 * The non-aggregate `metric.name` field is the implicit groupby; the aggregate
 * `count(metric.name)` is the sampling-extrapolated event count per series.
 * (The trace-items attribute-values endpoint is an autocomplete — it returns
 * only a frequency-ranked, unstable subset — so it cannot enumerate the full
 * set.)
 *
 * Output: two columns on stdout, "<metric.name>  <event-count>", sorted by
 * event count descending. A summary line is written to stderr.
 *
 * Auth: reads a Sentry API token from `.api-key` in the repo root
 * (override with SENTRY_TOKEN or SENTRY_TOKEN_FILE).
 *
 * Usage:
 *   node list-metric-namespaces.js [org-slug] [--days N]
 *
 *   # examples
 *   node list-metric-namespaces.js your-org-slug            # last 7 days (default)
 *   node list-metric-namespaces.js your-org-slug --days 30  # last 30 days
 *
 * Env overrides:
 *   SENTRY_ORG           org slug (else: first positional arg, else auto-discover)
 *   SENTRY_DAYS          lookback window in days (else: --days, else 7)
 *   SENTRY_BASE_URL      default https://sentry.io
 *   SENTRY_PROJECT       project id, default -1 (all projects)
 *   SENTRY_TOKEN         token value (skips reading .api-key)
 *   SENTRY_TOKEN_FILE    path to token file, default ./.api-key
 *
 * Requires Node 18+ (uses the built-in global fetch).
 */


import fs from 'node:fs';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {fileURLToPath} from 'node:url';


const __dirname = path.dirname(fileURLToPath(import.meta.url));


const BASE_URL = (process.env.SENTRY_BASE_URL || 'https://sentry.io').replace(/\/+$/, '');
const PROJECT = process.env.SENTRY_PROJECT || '-1'; // -1 == all projects
const DATASET = 'tracemetrics'; // EAP dataset for Application Metrics
const METRIC_NAME_KEY = 'metric.name'; // reserved key holding the metric series name
const COUNT_FIELD = `count(${METRIC_NAME_KEY})`; // extrapolated event count per series
const DEFAULT_DAYS = 7;


// Parse `[org-slug]` and `--days N` / `--days=N` (also `-d N`) from argv.
const {values: FLAGS, positionals: POSITIONALS} = parseArgs({
  args: process.argv.slice(2),
  options: {
    days: {type: 'string', short: 'd'},
  },
  allowPositionals: true,
});


function resolveDays() {
  const raw = FLAGS.days ?? process.env.SENTRY_DAYS ?? DEFAULT_DAYS;
  const days = Number(raw);
  if (!Number.isInteger(days) || days <= 0) {
    throw new Error(`Invalid days value "${raw}": expected a positive integer.`);
  }
  return days;
}


const DAYS = resolveDays();
const STATS_PERIOD = `${DAYS}d`;


function readToken() {
  if (process.env.SENTRY_TOKEN) return process.env.SENTRY_TOKEN.trim();
  const tokenFile = process.env.SENTRY_TOKEN_FILE || path.join(__dirname, '.api-key');
  let raw;
  try {
    raw = fs.readFileSync(tokenFile, 'utf8');
  } catch (err) {
    throw new Error(`Could not read API token from ${tokenFile}: ${err.message}`);
  }
  const token = raw.trim();
  if (!token) throw new Error(`API token file ${tokenFile} is empty`);
  return token;
}


const TOKEN = readToken();


/** Parse an RFC 5988 Link header and return the "next" cursor if there are more results. */
function nextCursor(linkHeader) {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(',')) {
    if (!/rel="next"/.test(part)) continue;
    if (!/results="true"/.test(part)) return null;
    const m = part.match(/cursor="([^"]+)"/);
    return m ? m[1] : null;
  }
  return null;
}


async function apiGet(pathname, params = {}) {
  const url = new URL(`${BASE_URL}/api/0${pathname}`);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    // `field` is repeated, so its value is an array.
    for (const v of Array.isArray(value) ? value : [value]) {
      url.searchParams.append(key, String(v));
    }
  }
  const res = await fetch(url, {
    headers: {Authorization: `Bearer ${TOKEN}`, Accept: 'application/json'},
  });
  const body = await res.text();
  if (!res.ok) {
    throw new Error(`GET ${url.pathname}${url.search} -> ${res.status} ${res.statusText}\n${body}`);
  }
  return {data: body ? JSON.parse(body) : null, link: res.headers.get('link')};
}


async function resolveOrg() {
  const explicit = process.env.SENTRY_ORG || POSITIONALS[0];
  if (explicit) return explicit;


  const {data: orgs} = await apiGet('/organizations/');
  if (!Array.isArray(orgs) || orgs.length === 0) {
    throw new Error('No organizations are accessible with this token.');
  }
  if (orgs.length > 1) {
    const slugs = orgs.map((o) => o.slug).join(', ');
    console.warn(
      `Multiple organizations found (${slugs}). Using "${orgs[0].slug}". ` +
        `Pass an org slug as an argument or set SENTRY_ORG to choose another.`
    );
  }
  return orgs[0].slug;
}


// The EAP RPC caps a single query at ~1000 rows and then reports no further
// pages, so a large per_page silently truncates to the top-N by count. A
// smaller page lets the offset cursor actually walk the full set.
const PER_PAGE = 100;
const MAX_PAGES = 500; // backstop: 500 * 100 distinct names is well beyond any real org


async function listMetricNamespaces(org) {
  // Aggregated groupby on metric.name (with its event count), walking
  // offset-cursor pages. Dedupe with a Map keyed by name (aggregated pages can
  // overlap at boundaries; the count for a given name is identical either way).
  // The endpoint keeps reporting a "next" cursor even past the last real page,
  // so we stop on the first page that is short or adds no new names, with a
  // hard page cap.
  const counts = new Map();
  let cursor;
  for (let page = 0; page < MAX_PAGES; page++) {
    const {data, link} = await apiGet(`/organizations/${org}/events/`, {
      dataset: DATASET,
      field: [METRIC_NAME_KEY, COUNT_FIELD],
      sort: `-${COUNT_FIELD}`,
      per_page: PER_PAGE,
      project: PROJECT,
      statsPeriod: STATS_PERIOD,
      referrer: 'api.explore.metric-options',
      cursor, // undefined on the first page
    });
    const rows = data?.data ?? [];
    const before = counts.size;
    for (const row of rows) {
      const name = row[METRIC_NAME_KEY];
      if (name) counts.set(String(name), Math.round(Number(row[COUNT_FIELD]) || 0));
    }
    cursor = nextCursor(link);
    // Stop on the last page (short page), a page with no new names, or no cursor.
    if (rows.length < PER_PAGE || counts.size === before || !cursor) break;
  }
  // Sort by event count descending, then name ascending.
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}


async function main() {
  const org = await resolveOrg();
  const rows = await listMetricNamespaces(org);


  console.error(
    `Application Metric namespaces in "${org}" ` +
      `(${PROJECT === '-1' ? 'all projects' : `project ${PROJECT}`}, last ${DAYS}d): ${rows.length} ` +
      `(count = extrapolated events sent)`
  );
  const nameWidth = rows.reduce((max, [name]) => Math.max(max, name.length), 0);
  for (const [name, count] of rows) {
    console.log(`${name.padEnd(nameWidth)}  ${count.toLocaleString('en-US')}`);
  }
}


main().catch((err) => {
  console.error(`\nError: ${err.message}`);
  process.exit(1);
});
