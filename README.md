# Sentry Metric Namespace Counter

Lists every distinct Application Metric name (series) in a Sentry organization,
along with the number of events sent for each, over a configurable lookback
window (default: last 7 days).

## Requirements

- Node.js 18+ (uses the built-in global `fetch`)
- A Sentry API token with access to the organization
  ([create one here](https://sentry.io/settings/account/api/auth-tokens/)).
  It needs the `org:read`, `project:read`, and `event:read` scopes — without
  them the API returns `403 Forbidden`.

## Setup

1. Clone this repo.
2. Put your Sentry API token in a file named `.api-key` in the repo root:

   ```sh
   echo "your-sentry-token" > .api-key
   ```

   (`.api-key` is gitignored, so it won't be committed.)

## Usage

```sh
node list-metric-namespaces.js [org-slug] [--days N]
```

Examples:

```sh
node list-metric-namespaces.js your-org-slug            # last 7 days (default)
node list-metric-namespaces.js your-org-slug --days 30  # last 30 days
```

If no org slug is given, the script auto-discovers it from the token (using the
first organization if the token has access to several).

### Output

Two columns on stdout — `<metric.name>  <event-count>` — sorted by event count
descending. A summary line goes to stderr, so you can pipe stdout to a file:

```sh
node list-metric-namespaces.js your-org-slug > metrics.txt
```

## Configuration (environment variables)

| Variable            | Description                                              | Default            |
| ------------------- | -------------------------------------------------------- | ------------------ |
| `SENTRY_ORG`        | Org slug (else: first positional arg, else auto-discover) | auto-discover      |
| `SENTRY_DAYS`       | Lookback window in days (else: `--days`)                  | `7`                |
| `SENTRY_BASE_URL`   | Sentry base URL                                          | `https://sentry.io` |
| `SENTRY_PROJECT`    | Project ID, `-1` = all projects                          | `-1`               |
| `SENTRY_TOKEN`      | Token value (skips reading `.api-key`)                   | —                  |
| `SENTRY_TOKEN_FILE` | Path to token file                                       | `./.api-key`       |

## How it works

Application Metrics are EAP trace items in the `tracemetrics` dataset; each
event carries its series name in the reserved attribute `metric.name`. The
script enumerates all series names with an aggregated groupby query against the
events endpoint:

```
GET /api/0/organizations/{org}/events/?dataset=tracemetrics
    &field=metric.name&field=count(metric.name)
```

The non-aggregate `metric.name` field is the implicit groupby and
`count(metric.name)` is the sampling-extrapolated event count per series. The
script pages through results with an offset cursor (100 rows per page) and
dedupes by name, since a single query caps at ~1000 rows and aggregated pages
can overlap at boundaries.
