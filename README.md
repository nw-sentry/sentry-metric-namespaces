# Sentry Metric Namespace Counter

Lists every distinct Application Metric name in a Sentry org, with the number of
events sent for each. Node 18+, no dependencies.

## Quick start

```sh
echo "your-sentry-token" > .api-key          # needs org:read, project:read, event:read
node list-metric-namespaces.js your-org-slug
```

```
Application Metric namespaces in "your-org" (all projects, last 7d): 34
ui.element.load_time     710,413
browser.web_vital.lcp    255,108
request.duration         129,961
...
```

Create a token at
[sentry.io/settings/account/api/auth-tokens](https://sentry.io/settings/account/api/auth-tokens/).
`.api-key` is gitignored.

## Options

```sh
node list-metric-namespaces.js                    # auto-discover org, last 7 days
node list-metric-namespaces.js your-org --days 30 # last 30 days
node list-metric-namespaces.js your-org > out.txt # results to stdout, summary to stderr
```

Overridable via env: `SENTRY_ORG`, `SENTRY_DAYS`, `SENTRY_PROJECT` (`-1` = all),
`SENTRY_TOKEN`, `SENTRY_TOKEN_FILE`, `SENTRY_BASE_URL`.

<details>
<summary>How it works</summary>

Application Metrics are EAP trace items in the `tracemetrics` dataset, each
carrying its series name in the reserved attribute `metric.name`. The script
groups by that attribute:

```
GET /api/0/organizations/{org}/events/?dataset=tracemetrics
    &field=metric.name&field=count(metric.name)
```

The non-aggregate `metric.name` is the implicit groupby; `count(metric.name)` is
the sampling-extrapolated event count. Results are paged with an offset cursor
(100/page) and deduped by name, since a single query caps at ~1000 rows and
aggregated pages can overlap at boundaries.

</details>
