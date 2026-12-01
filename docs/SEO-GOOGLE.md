# Google and search visibility

The public site build now emits canonical URLs, Open Graph metadata, Organization JSON-LD, `robots.txt`, and a root `sitemap.xml`. The site URL defaults to the current Fox Digital Worker URL and can be changed in `site.config.json`. `googleSiteVerification` is an optional Search Console verification token; it is public verification metadata, not an account password or API key.

## After a production release

1. Confirm the public business details are accurate and fill `legalName`, `businessAddress`, and `contactEmail` in `site.config.json`. Do not publish guesses.
2. Rebuild and deploy the site, then confirm `/robots.txt` and `/sitemap.xml` return HTTP 200 and the canonical links use the deployed host.
3. The exact HTTPS URL-prefix property has been created in the signed-in Google Search Console account.
4. The property's HTML meta verification value is configured in `site.config.json`. Rebuild and deploy it, then click Verify in that property. Keep account credentials in Google's sign-in flow; never put them in this repository.
5. Submit `https://fox-digital.quinnlanfox20.workers.dev/sitemap.xml` in Search Console and inspect the homepage and pricing page with URL Inspection.
6. Review Search Console's indexing and performance reports after Google has had time to crawl. Submission helps discovery; it does not guarantee indexing or ranking.

Current state: the property exists, but the verification meta tag is not live yet and the sitemap has not been submitted.

The sitemap includes only public home, pricing, work-types, and payment pages. Private project status pages carry `noindex` and are not listed. The robots file does not block the status page because Google must be allowed to read a `noindex` instruction. The API path is disallowed from crawling; this is a crawl hint, not an access-control mechanism.

Google references:

- [Build and submit a sitemap](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap)
- [Block search indexing with `noindex`](https://developers.google.com/search/docs/crawling-indexing/block-indexing)
- [Canonical URLs](https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls)

Do not add untrue testimonials, fake ratings, an invented address, or a Google Business Profile at an address where Fox Digital does not serve customers.
