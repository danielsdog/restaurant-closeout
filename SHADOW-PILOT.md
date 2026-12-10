# Operator guide for a shadow close

## Start on the designated station

Use the GM-approved computer, Windows account and regular browser profile. During the shadow pilot, prepare the official close through the existing process and compare the app’s output alongside it. Keep shadow CSVs in the operator’s designated folder and label them as shadow copies when sharing. Rehearse with the fictional samples before using any operator-approved data.

1. Open `index.html` in Chrome. Enter the expected store and business date from the close schedule, then upload the export.
2. Check the source rows and totals against the official close, and ask the GM about any difference. If this browser has no approval history, confirm with admin or the closeout archive that there is no earlier approval for the store and date before checking the first-approval box.
3. Approve and download the shadow CSV. Record whether the fields matched, active prep and correction minutes, and any added manual steps. Use issue categories such as wrong date, missing metric or unexpected revision. Keep sales, food costs, prices, labor totals, notes and employee details out of the timing or support log.

## What the device keeps

- The app displays the imported source name and figures in the working tab. The uploaded CSV and note text are excluded from the app’s browser database. The approved download contains the note and figures.
- The browser profile keeps the store and date, four aggregate values, source filename, approval time, linked report IDs and a note digest. Anyone who can use that profile can look up the local history. Use descriptive, redacted filenames and avoid personal information in notes. The digest lets the app recognize a matching note and does not encrypt the data.
- The app has no upload or telemetry and blocks script connections. The normal browser and operating system still control Downloads, extensions, shared folders and sync. Use the operator-approved archive location and access settings. Before handing off the computer, click **Clear this close from the screen**, close the tab and lock or sign out of the account. The clear button leaves browser history and files in place.

## Rehearse a replacement with admin

1. For a correction in the existing local chain, import the corrected figures, review the changes and approve a new revision.
2. In the normal reporting channel, identify the store/date, **new report ID** and **report ID it replaces**. The CSV labels these `report_id` and `replaces_report_id`. During the shadow pilot, use fictional files to rehearse this exchange. Follow the current official correction process for live submissions.
3. Admin confirms which ID they received and will use for that store/date, and marks the earlier file superseded in the archive. The GM keeps the originals and acknowledgment under the operator’s retention rules.

## If the tool fails

If data is missing, the app or storage fails, the deadline approaches, or the archive has an earlier approval that the current browser cannot see, finish through the usual closeout process. Tell the GM and admin which official report to use. Keep the official close on time, record the reason and fallback minutes, and send the founder only a redacted description or fictional reproduction. A different machine or cleared browser may show an empty history for an already approved close. Avoid creating a second revision 1 in that situation.

Before a real-data shadow session, ask the operator: “Which device and profile may we use, who owns the archive and acknowledges corrections, how long should we keep the files and browser history, and can you provide the redacted source exports, exact field definitions and trading-date rules, and three matching accepted closes?”

Use [the three-close worksheet](RECONCILIATION.md) to track which figures were available at the deadline and which were adjusted later.
