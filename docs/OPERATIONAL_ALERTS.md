# Operational alerts

## Cloudflare email delivery

Two email policies are enabled for the connected Cloudflare account email:

- **Workers requests over 1.6K in 7 days** — an existing enabled usage monitor. Its unit is request count, not cost, and it does not limit or stop traffic.
- **Fox Digital Worker real-time issues** — an enabled `workers_observability_real_time_issue` notification policy. Cloudflare Workers Issues detects uncaught exceptions, failed invocations, Worker 5xx responses and error logs; the alert emails when a real-time issue is detected. The policy is enabled with one email destination. [Cloudflare Alerts](https://developers.cloudflare.com/notifications/), [Workers Issues](https://developers.cloudflare.com/workers/observability/issues/).

The runtime issue policy does not detect every business condition by itself. For example, a denied Google API permission is a handled response rather than an uncaught Worker exception.

## Application-level detection

Migration `0024_operational_alerts.sql` adds a small, deduplicated owner alert log. The Security page lists open and resolved events and lets the owner resolve them. Alerts contain a generic summary, category and occurrence count; they do not include customer details, credentials, raw API responses or exception text. Repeated events update at most once per five minutes per category.

The Worker records these signals:

- Unexpected API and D1 errors.
- Failed scheduled invocations.
- Agent task failures, expired leases and exhausted retries.
- Repeated owner sign-in failures at account lockout and authentication rate-limit thresholds.
- Google connection/report permission or provider errors.

These events are also emitted as sanitized error-level log messages where Cloudflare's real-time Worker issue policy can detect them. Technical details remain in the Cloudflare logs for investigation. If D1 itself is unavailable, the app alert write can fail; the Worker error is still logged for Cloudflare Issues.

## Monitoring limits

- Cloudflare Workers Logs/Issues are enabled for the production Worker. Review **Cloudflare dashboard → Workers & Pages → fox-digital → Observability → Issues** and **Observability → Logs**.
- The GitHub uptime workflow checks the public homepage, API health route and hosted-site route daily. Test/build workflows run for pushes and pull requests.
- No external email/SMS destination for per-category app alerts is integrated with the Fox Digital dashboard. The Cloudflare real-time Worker issue email is the configured external failure channel.
- The request usage monitor and Worker issue email are notifications, not traffic caps or spending limits.
