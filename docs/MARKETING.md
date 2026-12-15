# Fox Digital marketing operations

The marketing area is an organic-first workspace on the existing Worker, D1 and owner dashboard. It does not buy ads, send unsolicited messages, scrape personal data or enable paid AI. Drafts need owner approval. Until a verified platform publishing adapter exists, a due post is placed in the manual publishing queue and is never reported as published automatically.

## What is implemented

- Campaign records with dates, organic platform and objective. There is no budget field; non-zero or paid campaign requests are rejected.
- Owner-approved post scheduling with one publication record per content/platform pair. Due posts without an API connection become `manual_required`; repeated scheduler runs do not duplicate or mark them published.
- A branded 1080 × 1080 SVG creative is generated locally for each scheduled marketing draft. No image API or external image service is called.
- Owner-entered, zero-spend impressions, clicks, leads and conversions, plus a seven-day conversion summary.
- A weekly report for the last complete Monday–Sunday period. It includes aggregate inbound enquiries by service/source and verified metrics, and is unique per week.
- A Google OAuth connection flow for read-only Search Console / Analytics scopes and a separate Business Profile scope. OAuth state is short-lived and single-use. Refresh tokens are encrypted with AES-GCM before they reach D1; access tokens are not persisted. OAuth consent alone does not mark an API as verified or enable publishing.
- Owner-triggered Search Console reporting lists up to five authorized site properties and reads the top ten queries for the previous 28 complete days. Google Analytics reporting lists up to five accessible GA4 properties and reads daily sessions, active users and conversions for the previous 28 days. These are bounded read-only API requests; access tokens exist only in memory, and successful calls update the connection's verification timestamp.

## Google OAuth setup

1. In Google Cloud Console, create a project and an OAuth **Web application** client. Set the authorized redirect URI to exactly:

   `https://foxdigital.pages.dev/api/marketing/connections/google/callback`

2. Configure the Google OAuth consent screen and add the owner's Google account as a test user while the app is in testing. Enable Search Console API and Google Analytics Data API. For Business Profile, also obtain Google API project access approval before expecting its API to work.
3. In the repository, set these as **production Worker secrets** using Wrangler's secret prompt. Never paste them into chat, the dashboard, Git, a `.env` file committed to the repository, or D1:

   - `GOOGLE_OAUTH_CLIENT_ID` — OAuth Web application client ID.
   - `GOOGLE_OAUTH_CLIENT_SECRET` — matching client secret.
   - `MARKETING_TOKEN_KEY` — a randomly generated secret of at least 32 characters, used only to encrypt OAuth refresh tokens in D1.

   Run `npx wrangler secret put GOOGLE_OAUTH_CLIENT_ID`, `npx wrangler secret put GOOGLE_OAUTH_CLIENT_SECRET`, and `npx wrangler secret put MARKETING_TOKEN_KEY` from the repository root. Use the hidden prompt each time. Do not reuse `AUTH_PEPPER` or a Stripe secret for token encryption.
4. Sign in at `https://foxdigital.pages.dev/app/`, open Marketing, and choose the Google connection button that matches the scopes you want. After consent, the connections will remain `needs_review` until API access is separately verified. Do not interpret OAuth consent as a working Search Console, Analytics, Business Profile or publishing integration.
5. If disconnecting reports that Google's revocation could not be confirmed, remove the app under the Google Account's third-party access page as well. Fox Digital removes the local encrypted token regardless.

## Google API eligibility

- Search Console needs the Search Console API enabled in the OAuth project's Google Cloud Console and an account that can access a verified site property. The application can query only properties returned by `sites.list`.
- Analytics needs the Google Analytics Data API enabled and a Google account with access to a GA4 property. Reporting uses the official `runReport` endpoint and does not collect individual user records.
- Business Profile is not treated as connected just because OAuth succeeds. Google's current requirements include an organization account, a profile that has been verified and active for at least 60 days, a website on the profile, and project approval from Google. The current integration prepares OAuth only; it does not read or publish Business Profile data.

Official setup references: [Search Console API](https://developers.google.com/webmaster-tools), [Analytics Data API](https://developers.google.com/analytics/devguides/reporting/data/v1), [Business Profile API prerequisites](https://developers.google.com/my-business/content/prereqs).

Google Search Console's API uses OAuth 2.0 and supports a read-only scope; Google Analytics Data API reports use an authorized GA4 property. [Search Console authorization](https://developers.google.com/webmaster-tools/v1/how-tos/authorizing), [Analytics Data API](https://developers.google.com/analytics/devguides/reporting/data/v1). Google Business Profile requires an API project, an organization account, an eligible verified active profile, and Google's project access approval; the published prerequisite is a verified active profile for 60+ days. [Business Profile API prerequisites](https://developers.google.com/my-business/content/prereqs).

## Platform prerequisites and current state

The Dashboard shows all platforms as not connected until their required setup exists. No social publishing adapter has been verified, so automatic publishing is disabled for every platform.

| Platform | Needed before an integration can be tested | Current limitation |
| --- | --- | --- |
| Facebook Pages | Meta developer app, Page admin access, OAuth and Page publishing permission such as `pages_manage_posts`; app review may be required for production users. | No Meta OAuth or Graph API publisher is implemented. Manual drafts only. [Page Feed API](https://developers.facebook.com/docs/graph-api/reference/page/feed/) |
| Instagram Business | Professional Instagram account, Meta developer app, Instagram API product, user consent and publishing permission such as `instagram_business_content_publishing`; production app review applies. | No media upload/publish adapter. Manual drafts only. [Instagram API changelog and permissions](https://developers.facebook.com/docs/instagram/platform/instagram-api/changelog/) |
| TikTok | TikTok developer app, Content Posting API product, authorized creator, approved `video.publish` scope and app audit; video/photo media must meet TikTok's requirements. | No media upload/publish adapter. TikTok documents private-only visibility for unaudited direct-post clients. [Direct Post requirements](https://developers.tiktok.com/docs/en/content-posting-api-get-started) |
| LinkedIn | Developer app, OAuth; member publishing uses `w_member_social`. Organisation publishing uses `w_organization_social` and an eligible Page role. Restricted permissions require LinkedIn approval. | No Posts API adapter. Manual drafts only. [Posts API permissions](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api?view=li-lms-2026-01) |
| X | Developer app, account OAuth and an API access plan with write access. Confirm the current plan's fees and quotas before connecting. | No X API adapter; no API spend is authorised. Manual drafts only. |
| Google Business Profile | Google OAuth plus approved Business Profile API project access, organization account and eligible verified profile. | OAuth is prepared, but API access approval/location verification and a publishing adapter are still needed. No auto-posting. [Prerequisites](https://developers.google.com/my-business/content/prereqs) |
| Google Search Console | OAuth client and `webmasters.readonly`; owner must authorize a verified property. | OAuth flow is prepared; live API verification/sync is not yet implemented. |
| Google Analytics | OAuth client and `analytics.readonly`; owner must authorize a GA4 property. | OAuth flow is prepared; live reporting sync is not yet implemented. [Data API](https://developers.google.com/analytics/devguides/reporting/data/v1) |
| Google Ads | Google Cloud project/API access and OAuth to the Ads account; the account may have paid ads, which are explicitly prohibited here. | Copy can be drafted, but campaign creation, activation and Ads API writes remain disabled. No ads are active. [Google Ads API access](https://developers.google.com/google-ads/api/docs/get-started/make-first-call) |

## Security and operating limits

- Only signed-in owners can view marketing records, create campaigns, schedule posts, record metrics or start/disconnect Google OAuth.
- OAuth callback state is a cryptographically random one-time value stored hashed in D1 with a 10-minute expiry and owner binding.
- Only the Google OAuth refresh token is persisted, encrypted with AES-GCM. D1 stores metadata and ciphertext; it never stores client secrets or plaintext tokens.
- There are no automatic external posts because provider publishing adapters and credentials are not yet verified. Use the dashboard's manual tasks until an official integration is built and tested.
- All campaigns are organic and all recorded marketing spend is forced to £0. Google Ads remains preparation-only.
- AI inference stays off under the existing no-spend settings. Marketing copy and SVG graphics use deterministic local templates unless the owner later approves a cost-verified AI provider.
- Research is limited to first-party inbound enquiry aggregates and owner-entered/connected metrics. Prospect scraping and unsolicited outreach are not part of this system.
