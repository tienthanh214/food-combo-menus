# Gọi gọn menu feed

This repository holds dated Vietnamese restaurant menu snapshots with source links. For each menu, the workflow validates the JSON and serves the latest version and a manifest through GitHub Pages. Prices are indicative and depend on menu period, branch group and channel. Check the observation date and confirm the price at checkout.

Run `node export-menus.cjs _site` to validate and export the feed locally. Use a new version for any price correction. Push reviewed snapshots to `main` to trigger publishing.

See [scheduled menu review](review/README.md) for the daily check, source coverage and how to approve a new snapshot.
