# Scheduled menu review

GitHub Actions runs the check daily at about 03:17 Vietnam time and on demand. It reports all catalog menus, including each McDonald’s period and price group. The published catalog stays in the separate Pages workflow. The review job can read the repo and upload its report. The first GitHub-hosted run received HTTP 403 when checking crawl rules at Jollibee and Popeyes. The job reported both sources as unavailable.

Open **Actions → Check menus for review**. The run summary shows coverage, price changes and source failures. The `menu-review` artifact contains the full report, including possible new and missing items, source links and proposed drafts where a price changed.

A missing item can be a partial page or unavailable stock. Inspect it before removing an offer. A changed price can also come with different sides, sizes, fees or promo terms. Verify these before clearing the draft’s review flags. Variants with a detected change are listed for separate review.

When a snapshot is ready, remove `pendingReview` from the checked offers, run `node catalog.cjs diff FILE`, and submit the new version under `menus/<id>/<version>.json`. A reviewed change merged into `main` triggers the existing Pages deployment. Only extend the freshness window after verifying the entire snapshot.

## Collection by source

- **Jollibee** reads the seven existing pre-address category pages and compares the visible VND final price with the site's price markup. Possible name and size changes appear in the evidence for review.
- **Popeyes** reads the public delivery menu before address selection in Chromium. Product IDs associate listing cards with saved offers. The scan skips promotional headlines and ambiguous display prices. It covers the items loaded on the landing menu and reports unmatched items separately.
- **KFC, Lotteria, Manwah, McDonald’s, Pizza Hut and The Pizza Company** appear as capture-needed until there is matching evidence for their scopes. Submit a reviewer capture or use a permitted merchant feed. KFC and both pizza chains publish restrictions on automated access. The McDonald’s robots request was blocked during source verification, and Manwah’s public data did not confirm the saved Hà Nội buffet prices.

Feed or capture evidence can go in `review-inputs/<menu-id>.json`. Include the existing menu's scope, channel and exact context when it has one. Use the date the prices were observed in Vietnam and a source URL from that menu. The optional `offerId` is for a confirmed match to an offer on that source page. Omit it for a possible new product.

```json
{
  "menuId": "kfc",
  "scope": "VN-public",
  "channel": "web",
  "observed": "2026-12-28",
  "pages": [{
    "source": "https://kfcvietnam.com.vn/menu/fried-rosted-chicken",
    "rows": [{"name": "3 miếng gà rán", "price": 105000}]
  }]
}
```

For McDonald’s, a category export in the format accepted by `import-mcdonalds.cjs` can go in `review-inputs/mcdonalds-categories.json`. The check separates its prices into the existing periods and tiers and lists any unassigned price rows separately.

## Local run

```sh
npm ci --prefix review
review/node_modules/.bin/playwright install --only-shell chromium
MENU_REVIEW_BROWSER_TEST=1 node --test review/report.test.cjs
node review/report.cjs NEW_REPORT_DIRECTORY
```

Use `--offline` with a capture directory to generate a report from supplied evidence. All drafts and reports are written outside the catalog.
