# Fictional reconciliation replay

This exercise uses a fictional source export, [blank admin form](ADMIN-FORM.md), and [accepted report values](accepted-reports.json) for one fictional store. Node.js prepares app-format CSVs from [source snapshots](source-export.json). The browser test uses the actual file input and compares downloaded fields to the separately written expected reports for each business date. This JSON is a test fixture, separate from the app's CSV contract and any operator export.

For each close the source period runs 06:00 local to midnight at the end of the trading date. The deadline is 00:30 the following calendar day, using America/Los_Angeles. The modeled source publishes full snapshots. Test preparation selects the most recent snapshot visible by the comparison time. The app itself receives CSV values and has no knowledge of source publication times.

| Form field | Source or derivation | Unit and precision | Review |
| --- | --- | --- | --- |
| Store | Source store alias | Exact text | Compare to intended store. |
| Business date | Source trading date | YYYY-MM-DD | Confirm the covered period despite the after-midnight deadline. |
| Net sales | Sales cents ÷ 100 | USD, 2 decimals | Check report period and exclusions with the operator before real use. |
| Food cost | Food cost cents ÷ 100 | USD, 2 decimals | A null source stays blank in the input. Check whether food cost has posted. |
| Food cost % | Food cost ÷ net sales × 100 | Percentage points, 2 decimals | Zero sales yields a blank percentage. |
| Actual labor | Worked quarter-hours ÷ 4 | Hours, 2 decimals | Check for later aggregate adjustments. |
| Scheduled labor | Scheduled quarter-hours ÷ 4 | Hours, 2 decimals | Verify which schedule version the source used before real use. |
| Labor variance | Actual minus scheduled hours | Hours, 2 decimals | Positive variance prompts review and can still be approved. |

| Close | Deadline outcome | Accepted comparison |
| --- | --- | --- |
| A, Dec 1 | All fields available. The browser flags +0.75 hours over schedule and allows approval. | All eight fields match the fictional accepted report. |
| B, Dec 2 | At 00:30, food cost is blank. Line 3 identifies the missing value and blocks approval. | At 07:00 food cost appears. Re-import recovers and the export matches the later report. The report could not be reproduced at the deadline. |
| C, Dec 3 | All fields in the original submission match. | At 09:20 the source updates food cost and actual hours. The second approved export matches the replacement and points to the original report ID. |
| D, Dec 4 | The deadline is on Dec 5. The replay selects the 00:30 snapshot from an out-of-order feed and excludes the 01:00 update. | The accepted close has zero sales and a blank food cost percentage. The browser rejects the Dec 5 calendar date and approves the Dec 4 business date. |

Run `node tests/walkthrough.mjs` from the repository root to replay all four cases and the separate defensive checks. The timestamps represent availability in the exercise. Browser approval timestamps are generated at runtime.
