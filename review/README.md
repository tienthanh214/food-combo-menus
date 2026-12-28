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

## Connecting authorized feeds

The review job can read one or more HTTPS feeds using the optional GitHub Actions secret `MENU_REVIEW_FEEDS`. Configure an array of objects containing `url`, `menuIds` and an optional `bearer`. Each menu is assigned once. The endpoint returns `{"schema":1,"menus":[...]}` with the capture objects documented above. The workflow makes one request per configured feed and compares only the assigned scopes. It reports unavailable or omitted scopes separately. A provider with a different payload needs a small adapter to return this format.

Keep credentials in GitHub Secrets. Ask the provider for permission to include its item data and prices in the public Pages feed. Delivery partners can supply shop-specific delivery listings. Create a reviewed delivery snapshot for the specific store and channel before connecting its feed. Someone with access to a chain price book can supply the official web or dine-in scope.

An identical observation produces a report without a draft. The publisher also rejects date-only revisions in the published catalog. Only an actual menu change creates a new version. Verification dates in the review report are separate from the published snapshot's freshness window.

## Provider options in Vietnam

- Dashmote advertises a licensed restaurant data API tracking GrabFood, ShopeeFood and BeFood in Vietnam. It lists monthly refreshes. Ask for a sample by branch for the eight chains, the latest observation time, and public redistribution rights. Treat delivery data as a separate channel. [Vietnam coverage](https://dashmote.com/food-delivery-data/vietnam) · [Restaurant Data API](https://dashmote.com/restaurant-data-api)
- KiotViet FnB can retrieve menus by store and price book for authorized partners using OAuth and store identifiers. GrabFood publishes a partner SDK. Be publishes a Food API portal. ShopeeFood documents connecting a merchant's store to iPOS. These are potential merchant or platform arrangements. [KiotViet FnB](https://developers.fnb.kiotviet.vn/docs/integration-api/intro) · [GrabFood SDK](https://github.com/grab/grabfood-api-sdk-go) · [Be Food API](https://developers.be.com.vn/docs/food-api-10/15) · [ShopeeFood iPOS integration](https://merchant.shopeefood.vn/edu/article/huong-dan-tich-hop-iposvn-voi-shopeefood)
- Google Business Profile exposes structured food menus for managed locations when those merchants have populated them. The request needs business-management OAuth access. [GetFoodMenus documentation](https://developers.google.com/my-business/reference/rest/v4/accounts.locations/getFoodMenus)
- For Manwah's dine-in prices and Popeyes' first-party menu, Dcorp documents work with Golden Gate and VFBS and sells central menu management. These are leads for an authorized price-book export. A delivery listing cannot verify Manwah's buffet tiers or McDonald’s airport prices. [Golden Gate POS](https://dcorp.com.vn/chuoi-nha-hang-golden-gate) · [VFBS POS](https://dcorp.com.vn/kham-pha-vfbs-chuoi-fb-dang-van-hanh-thuong-hieu-popeyes-dominos-pizza-burger-king) · [Central menu management](https://dcorp.com.vn/vi/products/central-menu-management)
