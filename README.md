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

To package a copy for a demo, run `./scripts/package-demo.ps1` in PowerShell. Extract `dist/restaurant-closeout-demo.zip` and open its `index.html` in Chrome. The ZIP contains only the files needed to run the demo, the fictional samples and a quickstart.

1. Open this project folder in File Explorer and double-click `index.html`. Use **Open with → Chrome** or **Microsoft Edge** if needed. Keep the HTML, CSS, JavaScript and sample CSVs together. No server or setup command is needed.
2. In a regular browser profile, click **Load fictional demo**. It sets the expected store to DEMO-101 and the expected business date to December 8, 2026. To try a file import, leave those fields set and choose or drop `sample-clean.csv` in the import area. Import one file at a time.
3. Review $6,400.00 net sales, $1,920.00 food cost, 30.00% food cost, 82.50 actual hours, 80.00 scheduled hours and a +2.50 hour review flag. The source column shows the CSV row and the inputs to each formula. If the app finds no history, confirm this is the first approval for the fictional close in your demo archive and check the box. Add an optional note, approve, then click **Download approved CSV**.
4. Upload `sample-corrected.csv` for the same store and date. Under **Approve and export**, look for $1,920.00 → $1,856.00. The review table should show 29.00%. Review, approve, and download. In a fresh profile, the clean file is revision 1 and the corrected file is revision 2. The corrected CSV includes the previous report's ID in `replaces_report_id`.
5. Upload the clean file again. The former totals require explicit confirmation before they can replace the corrected file. Try changing the expected date or uploading `sample-errors.csv`. The app blocks approval and tells you whether to check the scope or fix specific source rows. Editing the note or importing again requires fresh review before download.

## Working rules

- Set the expected store and business date from the store's close schedule before approving a file. Check the source period for each total. A match verifies the CSV's stated store/date, and the pilot reconciliation verifies how those labels are assigned.
- If the imported scope differs, choose another file or use **Check expected store and date** to focus the field that needs review. Verify the intended close against the store schedule before changing either field.
- Use the designated device and regular browser profile. The browser saves the local approval history, which contains the store and date, four aggregate values, the exported food cost percentage, source file name, revision IDs, approval time and a digest of the note. The note text and uploaded CSV stay out of that history. The approved CSV contains the note.
- Reopening the page clears the working report. Enter the store/date again and expand **Local approval history** to find the full report IDs, their sources, and which revision is current locally. To download a matching approval again, re-import the same report, enter the same note and approve the review. A changed total, calculated percentage or note creates a replacement. Every import invalidates the active approval. The note stays in the tab only if the imported file identifies the same expected store and date. Changing scope, loading the demo, or clearing the screen removes it.
- The recipient still needs to receive and acknowledge a replacement through the existing submission channel. If this browser shows no history, confirm with admin or the archive before creating revision 1. If an earlier report exists or the designated history is unavailable, use the existing close process and tell the GM. Keep approved CSVs in the designated archive.
- If another tab changes local history for the same close, the app alerts you and clears any handoff draft or verification result in this tab. Use **Review latest revision** to check the change. **Refresh history** is available if the browser does not support alerts.
- On a shared station, use **Clear this close from the screen**, close the tab and lock or sign out. The button leaves browser history and downloaded files in place. See [the operator guide](SHADOW-PILOT.md) for storage, handoff and fallback.
- If a replacement upload fails, **Review previous file** reopens the last valid import for the expected store and date in this tab. Confirm that the earlier figures still apply and approve again. Changing the expected store or date discards this recovery option.
- When a CSV for the expected close is missing an amount or contains an invalid amount, **Use valid figures in manual entry** can prepare the valid figures for review. Add the missing values from the source reports and check the full result. Files with mixed scope, duplicate metrics, or malformed rows cannot use this option.
- Before sending an attachment, open **Verify a downloaded closeout CSV** and choose that file. The verifier compares the file’s figures, note, and report identifiers with the local approval. It distinguishes the current local revision from superseded, modified, and unknown files. For a modified file with a known report ID it names the changed fields without displaying their contents. Verification reflects the history at the time of the check.
- To look up a past approval, enter the store ID and click **Find recent approved dates**. Choose a date to see its local revision history. The list contains up to 30 dates from this browser profile.
- In **Local approval history**, choose a revision under **View approved figures for a revision** to check its recorded totals without importing the original CSV. New approvals also retain the filename and row number for each source figure under **Source rows for this revision**. When you choose an older revision, the comparison lists figures that differ from the latest local revision and indicates whether the note changed. This view is read-only.
- **Back up or restore local history** downloads a JSON file for the selected store and date. It contains aggregate figures, revision IDs, filenames and note digests. Keep it with the approved CSV in the operator’s archive. It is readable and contains no note text. Restore only a trusted backup after admin confirms it is current. The app refuses to overwrite an existing chain.
- **Approve and export** identifies the store, date and source. Find previous revisions, backup and restore, and downloaded file checks in **Report history and verification** below it.
- **Download a local approval register** lists the latest local approval and replaced report ID for up to 30 approved business dates at the selected store. The CSV includes approval times and IDs. Use it to compare with the official admin archive, where receipt is recorded.
- **Print approved report** checks the current local revision and opens the print view for its figures, note and report IDs. Select your printer or Save as PDF in Chrome. Use the downloaded CSV when the recipient expects a file they can verify in the app.
- If viewing in a spreadsheet, import store IDs as text if they contain leading zeros. Use the original CSV for comparing report IDs and sending to admin.
- If you need to prepare an input CSV manually, set the expected store and date and use **Download blank CSV template**. Fill only the four `value` cells. If using a spreadsheet, keep the store and date columns as text so the original labels survive saving as CSV. The template supplies no amounts.
- If the four metrics are split across two prototype-format CSVs, use **Combine two source CSVs**. Each file needs the same header, store, and business date. Include each metric once across both files and keep the pair at or below 1 MB. The review shows the original filename and row for each figure. The approved CSV identifies both sources and shortens very long filenames for that label.
- If you already have the four figures and do not need an input CSV, open **Enter totals manually**, enter them, and choose **Review entered totals**. If review finds an error, **Return to manual entry** takes you to the first marked field. Check the figures against the source reports and follow the usual approval steps. The approved export marks its source as `Manual entry`. Editing the reviewed entries requires another review and approval. A store or date change clears the manual fields.
- If a figure arrives late, **Download unapproved draft** saves the manual entries you have and leaves missing values blank. Keep the draft in the designated folder with the other closeout data. Set the same expected store and date, choose **Resume an unapproved draft**, fill the remaining values and review normally. Drafts contain no manager note or report approval.

## Prototype CSV and calculations

Use UTF-8 CSV up to 1 MB, with the header `store_id,business_date,metric,value` in order. Include exactly one row per metric for the same store/date. Store IDs are case-sensitive, use up to 64 letters, digits, underscores or hyphens, and begin with a letter or digit. Business dates are real dates in YYYY-MM-DD. Values are plain nonnegative decimals up to 999999999.99 with up to two decimal places. Blank values block approval. A repeated store, date and metric is a duplicate even if its values differ.

The parser stops above 32 nonblank records including the header, four columns, or 256 characters per field. It rejects unreadable UTF-8 and unsupported control characters. Notes accept up to 500 characters, including Unicode code points. A pasted note is preserved for editing and blocks approval if it exceeds the limit or contains unsupported controls. The CSV export preserves its existing columns and prefixes formula-like text with an apostrophe for spreadsheet handling.

| Field | Definition used in the demo |
| --- | --- |
| net_sales | Net sales in USD |
| food_cost | Supplied food cost in USD |
| actual_labor_hours | Aggregate actual hours |
| scheduled_labor_hours | Aggregate scheduled hours |
| Food cost percentage | Food cost ÷ net sales × 100, rounded to two decimal places, with ties rounded up. Zero sales yields a blank export field and an explanation. |
| Labor variance | Actual minus scheduled hours. Positive values prompt review. |

The schema is for the prototype. The operator's export, field definitions, acceptable values and reporting periods must be verified before building a real export mapping. `closeout-data.js` contains parsing and calculations, and `closeout-export.js` defines how approved files are written and checked. `closeout.js` manages the interface and `revisions.js` handles browser storage.

## Verify the app

From PowerShell in the project folder, with Chrome and Node.js 26 available, run:

```powershell
node --test tests/closeout-data.test.mjs
node tests/walkthrough.mjs
```

The test opens a disposable headless Chrome profile and runs the app offline. It uses localhost only for browser automation and writes fictional extracts and downloads to a temporary folder. Successful runs remove that folder. Failed runs keep it for debugging. To keep files after success, set `$env:CLOSEOUT_KEEP_ARTIFACTS = "1"` in PowerShell. Set `CLOSEOUT_BROWSER_PATH` to use a different browser binary, such as Edge, or a nonstandard install location. Use a regular browser profile for the actual demo.

The [fictional reconciliation replay](demo/reconciliation/README.md) documents the source snapshots, fictional admin form and download comparisons. It includes a value that appeared after the deadline and a zero-sales close with an after-midnight deadline. The GitHub Actions workflow is set up to run the offline walkthrough in Chrome and Edge on Windows. Physical tablet touch, native file picker behavior, spreadsheet application behavior and operator workflow remain manual checks. See [walkthrough evidence](WALKTHROUGHS.md) and the [backlog](BACKLOG.md).

## What a real pilot needs

**Pilot timing** is an optional tool for recording active preparation and correction seconds with the existing process or the prototype. Pause while waiting or interrupted. Download the timing CSV before clearing the close. It records the store/date, workflow and durations. An untimed phase is blank. The timer does not measure crew labor.

**Compare shadow-close timings** reads one timing file from each workflow for the same store and business date. It shows app time minus existing-process time. A comparison is unavailable for any phase that was untimed in either file. Treat the result as one observation and record it alongside the other pilot measures.

Operator approval, redacted exports available at the report deadline, a blank form, exact field rules and three accepted reports from one store. Keep the existing submission process official while comparing fields and tracking prep time and corrections. Synthetic verification does not measure accuracy or time saved in a restaurant. [Reconciliation worksheet](RECONCILIATION.md) · [Shadow operator guide](SHADOW-PILOT.md)
