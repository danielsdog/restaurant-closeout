# Three-close reconciliation

**Status: awaiting operator-approved evidence.** The current app and regression suite use fictional data. This checklist does not establish that the app can reproduce an accepted store closeout.

## Evidence to request

- One blank closeout form and three accepted closeouts from the same store, labeled **Close A**, **Close B**, and **Close C**. Include a corrected close if available, with the first submitted version, the accepted replacement, and a redacted record of when and why the change was made.
- The aggregate sales, food cost, and scheduled and actual labor exports the closer could see by each report deadline. If only a later export is available, include the available evidence of what changed and when. For each source, note the report name and filters, the trading period, the deadline and timezone, and when the figures first became visible to the closer.
- The GM or admin’s exact field definitions, units, formulas and rounding rules, including any manual adjustments or checks. Ask what to enter when a figure is missing or not final at the deadline.

Use a location alias consistently in all files. Exclude identifying employee or customer details, individual punches, and credentials. Keep approved operator files, amounts and identifying details in the operator-approved work area outside this project and out of source control, test fixtures, and support logs. Keep only blank templates and fictional examples here.

## Field map and decision owners

Complete this in the approved work area, replacing the candidate labels below with the exact form labels and adding any required fields the form contains. For each field record **source report and field, reporting period and timezone, units, formula, rounding, first availability, manual verification step and owner**. Record source versions or page/row references so another reviewer can trace the result.

| Candidate field | Decision still needed | Owner |
| --- | --- | --- |
| Store and business date | Confirm cross-source store mapping, deadline, trading-date cutoff, and how after-midnight activity is assigned. | GM and report admin |
| Net sales | Confirm source field, discounts, refunds, taxes or other exclusions, and whether the due-time total can change later. | GM or sales report owner |
| Food cost dollars | Confirm the exact figure used at close, its reporting period, and how later counts, transfers or postings affect the accepted number. | GM or inventory report owner |
| Food cost percentage | Ask whether the form requires this field, which cost and sales periods it uses, how to round it, and what to enter for zero sales. | Report admin |
| Actual labor hours | Confirm approved aggregate source, treatment of breaks and punch corrections, and availability at close. | GM or timekeeping owner |
| Scheduled labor hours | Confirm which schedule version counts and how shifts crossing the cutoff are handled. | GM or scheduling owner |
| Labor variance | Confirm whether required, the sign convention, calculation, precision and any follow-up threshold. | Report admin |
| Other required form fields | Identify them from the blank form and record the same evidence and decision owner for each. | Report admin |

## Comparison procedure

Create one row per required field per close. For a corrected close, keep the original and replacement evidence separate. Where the original submitted report was superseded, compare the app’s deadline result with the original as well as with the final accepted value. A match achieved only with a later adjustment does not establish a match at the deadline.

| Close / field | Source at deadline and timestamp | App output using deadline evidence | First submission | Final accepted value | Later adjustment and timestamp | Result | Owner / next action |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A, B, C / repeat for each required field | Pending | Pending | Pending | Pending | Pending | Pending evidence | GM to supply approved files |

Compare at the documented precision and units. Use **matched at deadline**, **matched only after a later adjustment**, **mismatch**, or **unresolved**. An unresolved row needs the exact question, an owner and a next action. Leave unavailable figures blank. Do not infer zero, use a later total as if it were available earlier, or assume an undocumented tolerance.

## Shadow-pilot checklist

- [ ] Confirm the operator approved the files and work area. Verify that the GM and admin agree on which accepted report and deadline apply to each close.
- [ ] Compare all required fields across A, B and C. Have the GM verify any manual step and admin confirm report values, precision and replacement history.
- [ ] Implement only source mappings supported by the evidence. Build fictional fixtures with the same relevant columns, structure and edge cases. Run the normal, invalid and corrected browser flows.
- [ ] Review each discrepancy with its owner. Rehearse the agreed correction and fallback with admin. Continue the existing official workflow during the shadow pilot.
