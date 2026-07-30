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
add_to_cart       710,413
checkout_clicked  255,108
button_pressed    129,961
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
