# Breeze Bond Cleaning — v70 source backup

Sanitized snapshot of Sites v70, source commit `2c46912bccda40251781a973d23c8274e690510a`. The main branch contains the sanitized v70 source. The root customer entry forwards to the live booking site at https://breeze-bond-cleaning-preview.cosmicmica4.chatgpt.site/.

The source includes the website assets, Workers, database schema migrations, build scripts and test fixtures. It does not include Git history, production data, customer records, Apps Script properties, receipts, database exports or credentials. Production fingerprints and deployment identifiers are replaced with unconfigured placeholders. Historical release notes and the generated Worker bundle are omitted.

To rebuild and run the offline integration test with Node.js 24:

    node tools/build-live.mjs
    node tools/test-welcome.mjs

The test uses an in-memory SQLite database, fictional customer details and simulated Stripe and Google responses. For a separate deployment, configure your own Sites project, Google Apps Script deployment URL, access fingerprints and secrets using private configuration. The Google Apps Script project and the hourly Dot task are managed separately. Do not deploy this backup over the live site.
