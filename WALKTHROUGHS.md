# Four role walkthroughs

I exercised the actual local page in headless Chrome. The automation selected files through the browser's file input, used the app's controls, entered notes and read the downloaded CSV files from disk. The roles and restaurant data were fictional. There was no timed demo or observation of restaurant staff.

## Findings in priority order

1. **Recipients need a replacement convention.** A second approved file for the same store/date has a different approval time and can contain corrected totals. Someone holding both can compare them, but neither file declares that it supersedes the other. Someone holding one file cannot verify it is current. A recipient can also see which reports were received but cannot infer which stores are missing without an expected-store checklist.
2. **A valid file can still reflect the wrong trading period or source definition.** The screen identifies the store, business date, file and source rows. It can flag mixed dates and malformed fields but cannot tell whether all four apparently valid totals came from the intended trading period. Before piloting, reconcile known closes against the operator's form. Use the existing submission channel with an agreed corrected-file convention.
3. **Import can move work upstream.** A manager still has to obtain totals, shape them into the demo schema if the source differs, verify apparent discrepancies, and submit through the existing channel. Measure all of that effort in the pilot.

## Closing manager

- Uploaded the clean sample and matched all six displayed measures. Added a note containing a comma and quotes, approved, downloaded, and checked the exported values and note against the screen. Editing the note and uploading a source again each disabled export until approval. Both sample downloads matched the files on disk.
- The error sample named the duplicate sales rows, blank food cost, nonnumeric actual hours, missing scheduled hours row, mixed stores and mixed dates. Approve and export stayed disabled.
- The simulated hesitation was where to make a correction and whether a note would survive a re-import. The interface directs the manager to fix the source CSV and now states when it clears a note. Export still needs to be sent through the site's usual channel.

## General manager

- DEMO-202 was 2.00 hours under schedule with no overage flag. DEMO-101 was 2.50 hours over and remained approvable. An incomplete report was blocked. A separate valid zero-sales file showed an unavailable percentage with a reason and a blank CSV field.
- Actual 82.50 hours minus scheduled 80.00 hours explains the arithmetic, but neither the totals nor the flag says when the overage happened, whether the schedule or punches were correct, or whether it was avoidable. Ask the closing manager about changes to staffing and whether source records were verified.
- In decision order, verify store and reporting period, distinguish blocked data from ready or approved data, then ask about labor variance if it matters to the district call. The smallest pilot gate is operator agreement on the date and field mapping, backed by a reconciliation to sample accepted reports.

## District manager or corporate operations

- DEMO-101 and DEMO-202 each produced usable approved exports with the same headers and formulas. DEMO-303 had an explicit missing-food-cost blocker and produced no export. The district recipient would learn about that blocker only if the store reported it.
- Reapproved a corrected DEMO-101 close for the same date. Food cost fell from $1,920.00 to $1,856.00 and the percentage from 30.00% to 29.00%. The separate CSV included the revised note. Both files remained on disk. Approval time indicates order on this device and does not establish which file admin accepted.
- Before expanding, require consistent reconciliation, a defined due time and recipient, an owner for the current file, and evidence that setup repeats at store two. The founder owns mapping and support during the pilot. The operator names a GM for source checks and a district/admin owner for receipt and replacement. If chasing late or corrected files recurs, test a receipt and replacement log to help admin decide which store to call and which file to use.

## Crew member and shift lead

- Simulated a missing inventory count by leaving the food cost input blank and uploading as the manager. The app flagged the source row and blocked approval. After simulated upstream verification and correction, uploading a complete file made approval available again.
- The crew member tells the shift lead which count or punch is suspect, where it was recorded, and when. The lead can verify the count or point to the relevant shift record. The authorized manager resolves the source entry or asks the operator's designated timekeeper to review a punch, then regenerates the aggregate export. Crew members do not need the app. A punch review and actual source correction were simulated.
- An approved close may still require manual entry into the reporting destination. If a missing punch yields a plausible aggregate instead of a blank, the prototype may accept it. Use one handoff through the existing shift log with the store/date, source item, owner and resolution status. Keep names and per-person time records upstream.

## Prioritized improvements to validate

1. Map one real export so the closer spends less time reshaping and re-entering numbers.
2. Test a way to retain the note during a same-close correction without carrying it into another store or date.
3. Test an explicit corrected-file marker and recipient acknowledgment if admin has trouble choosing the current file.

## Changes after the walkthrough

Clarified why approval is blocked and when a new import clears the note. Added the approval time to the screen, made zero-sales source values easier to read, and tightened header comparison. Reran the four browser walkthroughs and the additional checks for impossible dates, invalid CSV quotes, quoted values, spreadsheet-safe text export and document width at emulated tablet and phone sizes. These passed. Native file picker interaction, physical tablets, vendor systems, restaurant delivery and actual manager behavior remain unverified.

# Pilot-readiness iteration

Ran the existing browser tests from the new project folder before modifying the app. The original flow verified the normal export and blocked the invalid sample. A corrected same-date export had its own filename but did not reference the earlier approval. The CSV itself supplied all store/date information, leaving no independent check against the close the manager intended to prepare.

After the updates, the automated walkthrough used the page's actual file input, note field, approval buttons and browser downloads. It verified:

- Exact store/date, totals, notes and other fields in the first and corrected CSVs. The revised food cost is $1,856.00 and the exported percentage is 29.00%.
- Expected store and date are required. A valid wrong-store or wrong-date file blocks approval. An expected-scope edit, note edit or re-import clears the active approval.
- The error sample catches a duplicate metric, mixed stores and dates, blank food cost, invalid actual hours and an omitted scheduled-hours row. Impossible dates and malformed quotes are rejected. Quoted CSV values, zero-sales reporting and positive/negative labor variance still work.
- A changed note creates a linked revision. Corrected totals create a linked revision and show what changed. The current revision survives reload. Reordered rows, a renamed CSV and equivalent numeric formatting reuse the existing revision if the note is also the same. A match to a superseded set of totals requires explicit acknowledgment.
- A second tab cannot replace a revision it has not reviewed or download a snapshot superseded by the other tab. Simulated storage denial blocks approval and points to the usual close process.
- All three sample links download the expected bytes. The document fits emulated phone and tablet widths.

Verified in automated Chrome on Windows with fictional data. Edge, physical devices, operator CSVs, report definitions, recipient behavior and real timing remain unverified. The recorded current revision is local approval state and has no receipt from admin.

## Shadow-pilot data handling checks

Ran `node tests/walkthrough.mjs` after each group of changes in the Windows project folder. The final suite checks the original export header and exact approved fields and revision links. The normal, invalid and corrected closes passed with the current app.

| Boundary | Check and result |
| --- | --- |
| Import | Rejected oversized bytes, records and fields, extra columns, out-of-order headers, malformed quotes, invalid UTF-8 and unsupported controls. Also retested missing values, duplicate metrics, impossible dates, wrong store/date and zero sales. An imported HTML-shaped filename rendered as literal text. |
| Export | Verified quoting for commas and double quotes, a numeric negative labor variance, a blank percentage for zero sales, and apostrophe protection for formula-like note and filename text, including leading invisible text and a full-width equals sign. Notes had a 500-character input limit. Checked downloaded bytes. Spreadsheet application behavior was not tested. |
| Local retention | Inspected IndexedDB after approval. It saved four aggregate figures, source filename, IDs, time and a note digest under the store/date. The note text was present in the approved download and absent from the revision record. The working screen cleared on request while history remained readable. |
| Revision continuity | Simultaneous approval attempts in two tabs produced one revision and a review prompt on the losing tab. An outdated approval could not download. Deleting the actual test database blocked the open tab from re-exporting and required an archive check after reload. A separate Chrome browser context represented a device without history and also required that check. Malformed history and simulated storage denial each blocked approval and export. |
| Network and logging | Chrome instrumentation collected request schemes and console event types through the page loads, imports, approvals and downloads. Only local file, blob and data activity was observed and there were no page console calls. A local fetch probe triggered the page's connection policy. The app has no telemetry or reporting endpoint. Browser extensions, OS sync and the recipient's submission channel were outside the test. |

The operator still needs to approve data use, provide the source exports and accepted reports, and confirm device access, field definitions, archival retention and who acknowledges corrections. Use `SHADOW-PILOT.md` to rehearse the first close.

## Portfolio verification

The [fictional reconciliation replay](demo/reconciliation/README.md) uses source snapshots with modeled publication times, an admin form, and independently written report expectations. Chrome verified the normal deadline match, the blocked report that could be reproduced only after a late food-cost figure, and both submissions of the corrected close, including the report ID link. The test compared eight exported fields for each approved version. The app continues to accept the same CSV contract.

On import the page focuses the review heading. From a failed import, Tab and Enter reached the retry link and returned focus to the file upload. The browser then accepted the replacement. The page fit emulated laptop (1366 px), tablet (768 px), and phone (390 px) widths and showed the approval shortcut for a matching report. Physical tablet touch and the native file-picker dialog remain manual.

The complete walkthrough passed from the extracted ZIP in both Chrome and Edge on Windows, with DevTools offline mode enabled for all browser contexts. The test confirmed that each app tab reported itself offline and that it issued no external requests during the walkthrough.
