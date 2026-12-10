# Restaurant closeout

A local tool for closing managers who need to check sales, food cost and labor figures before sending a nightly report. Copying between source reports and the admin form creates opportunities for mismatched dates, missing entries and duplicate figures. This prototype validates one store and trading date at a time, shows where numbers came from, and exports a manager-approved CSV with a revision ID.

```mermaid
flowchart LR
    A[Source CSV on the device] --> B[Browser validates store, date and totals]
    B --> C[Manager reviews and approves]
    C --> D[(Local browser revision history)]
    C --> E[Approved CSV download]
    E --> F[Admin via the existing reporting channel]
```

The MVP runs locally with HTML, CSS, JavaScript and IndexedDB. The browser handles CSV parsing, calculations and downloads. There is no server, automatic submission or vendor integration. Any future shared operator workspace would need permissions, audit history and recovery based on pilot evidence.

## Open and try it on Windows

1. Open this project folder in File Explorer and double-click `index.html`. Use **Open with → Chrome** or **Microsoft Edge** if needed. Keep the HTML, CSS, JavaScript and sample CSVs together. No server or setup command is needed.
2. In a regular browser profile, click **Load fictional demo**. It sets the expected store to DEMO-101 and the expected business date to December 8, 2026. To try a file upload, leave those fields set and select `sample-clean.csv` under **Upload prototype CSV**.
3. Review $6,400.00 net sales, $1,920.00 food cost, 30.00% food cost, 82.50 actual hours, 80.00 scheduled hours and a +2.50 hour review flag. The source column shows the CSV row and the inputs to each formula. If the app finds no history, confirm this is the first approval for the fictional close in your demo archive and check the box. Add an optional note, approve, then click **Download approved CSV**.
4. Upload `sample-corrected.csv` for the same store and date. Under **Approve and export**, look for $1,920.00 → $1,856.00. The review table should show 29.00%. Review, approve, and download. In a fresh profile, the clean file is revision 1 and the corrected file is revision 2. The corrected CSV includes the previous report's ID in `replaces_report_id`.
5. Upload the clean file again. The former totals require explicit confirmation before they can replace the corrected file. Try changing the expected date or uploading `sample-errors.csv`. The app blocks approval and tells you whether to check the scope or fix specific source rows. Editing the note or importing again requires fresh review before download.

## Working rules

- Set the expected store and business date from the store's close schedule before approving a file. Check the source period for each total. A match verifies the CSV's stated store/date, and the pilot reconciliation verifies how those labels are assigned.
- Use the designated device and regular browser profile. The browser saves the local approval history, which contains the store and date, four aggregate values, source file name, revision IDs, approval time and a digest of the note. The note text and uploaded CSV stay out of that history. The approved CSV contains the note.
- Reopening the page clears the working report. Enter the store/date again to see the latest local approval. To download it again, re-import matching totals, enter the same note and approve the review. The app reuses the same revision, source label, approval time and ID. Changing a total or note creates a replacement. A new import or expected-scope edit clears the note and approval in the tab.
- The recipient still needs to receive and acknowledge a replacement through the existing submission channel. If this browser shows no history, confirm with admin or the archive before creating revision 1. If an earlier report exists or the designated history is unavailable, use the existing close process and tell the GM. Keep approved CSVs in the designated archive.
- On a shared station, use **Clear this close from the screen**, close the tab and lock or sign out. The button leaves browser history and downloaded files in place. See [the operator guide](SHADOW-PILOT.md) for storage, handoff and fallback.
- If viewing in a spreadsheet, import store IDs as text if they contain leading zeros. Use the original CSV for comparing report IDs and sending to admin.

## Prototype CSV and calculations

Use UTF-8 CSV up to 1 MB, with the header `store_id,business_date,metric,value` in order. Include exactly one row per metric for the same store/date. Store IDs are case-sensitive, use up to 64 letters, digits, underscores or hyphens, and begin with a letter or digit. Business dates are real dates in YYYY-MM-DD. Values are plain nonnegative decimals up to 999999999.99 with up to two decimal places. Blank values block approval. A repeated store, date and metric is a duplicate even if its values differ.

The parser stops above 32 nonblank records including the header, four columns, or 256 characters per field. It rejects unreadable UTF-8 and unsupported control characters. Notes accept up to 500 characters. The CSV export preserves its existing columns and prefixes formula-like text with an apostrophe for spreadsheet handling.

| Field | Definition used in the demo |
| --- | --- |
| net_sales | Net sales in USD |
| food_cost | Supplied food cost in USD |
| actual_labor_hours | Aggregate actual hours |
| scheduled_labor_hours | Aggregate scheduled hours |
| Food cost percentage | Food cost ÷ net sales × 100, rounded for display and export. Zero sales yields a blank export field and an explanation. |
| Labor variance | Actual minus scheduled hours. Positive values prompt review. |

The schema is for the prototype. The operator's export, field definitions, acceptable values and reporting periods must be verified before building a real export mapping. `closeout.js` handles parsing, validation and the interface. `revisions.js` reads and saves approvals using browser storage.

## Verify the app

From PowerShell in the project folder, with Chrome and Node.js 26 available, run:

```powershell
node tests/walkthrough.mjs
```

The test opens a separate headless Chrome profile, uses localhost only for browser automation, and writes fictional extracts and downloads to a temporary folder. Set `CHROME_PATH` if Chrome is outside its standard location. It checks the usual close, malformed and incomplete imports, corrected revisions, keyboard recovery, reload and two-tab behavior, storage loss, and outbound requests. The sandbox override is limited to the automated Chrome process in its disposable profile. Use a regular Chrome profile for the actual demo.

The [three-close replay](demo/reconciliation/README.md) documents the synthetic source snapshots, fictional admin form and download comparisons, including a value that appeared after the deadline. The GitHub Actions workflow runs the same browser command on Windows. Physical tablet touch, native file picker behavior, spreadsheet application behavior and operator workflow remain manual checks. See [walkthrough evidence](WALKTHROUGHS.md) and the [backlog](BACKLOG.md).

## What a real pilot needs

Operator approval, redacted exports available at the report deadline, a blank form, exact field rules and three accepted reports from one store. Keep the existing submission process official while comparing fields and tracking prep time and corrections. Synthetic verification does not measure accuracy or time saved in a restaurant. [Reconciliation worksheet](RECONCILIATION.md) · [Shadow operator guide](SHADOW-PILOT.md)
