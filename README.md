# Breeze_Bond_FB_Wesbite

## Breeze Bond Cleaning Booking Page

A responsive English bond-cleaning booking page styled to match the Breeze Domestics website, served at bond.breezedomestics.com.au.

### Publish with GitHub Pages

1. Open **Settings → Pages**.
2. Set **Source** to **Deploy from a branch**.
3. Select **main** and **/(root)**, then **Save**.
4. Wait for the Pages deployment and use the **Visit site** link shown by GitHub.

The page is `index.html`; `.nojekyll` lets GitHub serve it directly. No build or installation is required. The official logo, banner photo and Metropolis regular/bold fonts are embedded in the HTML, so it does not depend on external asset loading.

### Booking

The page embeds the Breeze **Zenbooker** booking widget (Bond Cleaning service) in the `#quote-request` section. Customers enter their postcode, choose bedrooms, bathrooms, levels and extras, see an instant GST-inclusive price, propose times and save a card ($0 deposit). Bookings arrive in Zenbooker as service requests for Breeze to confirm.

Prices, extras, questions and branding are managed in Zenbooker, not in this file. The widget is loaded from `cdn.zenbooker.com`.

### Contact and branding

- Website: https://breezedomestics.com.au/
- Public enquiries: admin@breezedomestics.com.au
- Phone: 1300 584 385
- Brand colour: `#262262`; secondary grey: `#707070`

The public contact settings are in `BREEZE_CONFIG` near the end of `index.html`.
