# Preview change log

## 2026-12-03 · BreezeWelcome
The booking form and separate deposit page accept BreezeWelcome for A$10 off the final on-site balance. The A$40 booking deposit is unchanged. Existing discounts are preserved. The preview does not charge a card.

## v17 - first-visit flow (2026-11-09)
- Approved after user reviewed the plan; no real enquiries connected.
- Flow: service > home > included scope > extras > estimate > contact details preview.
- Optional preparation updates in place; no preparation or photo prerequisite.
- Contact information stays only in the current DOM; never saved, included in downloads or sent. Cleared on page exit.
- Non-personal service selections continue to use versioned local storage and current-price recalculation.
- No changes to rate values, extras GST percentage, or base GST treatment.
- Rollback: deploy saved v16 version below; preserve site access and verify the result.

## v16 - scan-first edition
Saved version: appgprj_6af06e5f8a388191b801c141c4da9c7e~appgver_03f40be4e09c8191ba0441d1de717423
Source: 10ce3291496f3686faf40df8cb8fe68e3daac414
Private full backup: libfile_b5542fb6121081918b308a34c1bf1de1
Verified complete Git bundle, ZIP integrity, and 13 deployed/source assets.

## v15 - responsive edition
Saved version: appgprj_6af06e5f8a388191b801c141c4da9c7e~appgver_6c6b2144bd988191bff5cdcceb9d05f7
Source: 6794b264edfa84c609bfa825028702952458b7c5
Private full backup: libfile_b222a622870c819188172c33ce2c868a

## v18 - remove repeated estimate-panel notes
Removed repeated preview, storage-explanation and preparation/photo paragraphs from estimate panel. Clear saved choices remains usable; actual storage errors and clear feedback remain visible. Price and flow unchanged.
Rollback saved v17: appgprj_6af06e5f8a388191b801c141c4da9c7e~appgver_0c10af672a848191862518a30493698e
Private complete backup: libfile_c21ea528b3508191b69534fd90657faa

## v19 - readiness before contact dialog
Contact fields removed from main page. Either continue after any readiness selections or skip to open same-page accessible dialog. No readiness requirement; no real sending.
Rollback v18: appgprj_6af06e5f8a388191b801c141c4da9c7e~appgver_20df4d51bae8819194cb813e00cbea4e
Private complete backup: libfile_662d0e2a720481918d9a640a2e5d7059

Latest v19 correction: removed manual Save my selections and Clear saved choices controls. Non-personal selections still save automatically; contact clearing is separate and remains.
