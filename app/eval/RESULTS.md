# Eval results (2026-12-04 14:14 UTC)

| Request | Service | Facts | Criteria (app) | Criteria as expected | Tries | Sentences | Judge: unsupported / added | M1 calls | Text to JSON | Cost | Time | Result |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 01-lumbar-mri-short-pt | lumbar_mri | 19 | 4/5 met, 1 not met | 7/7 | 1 | 10 | 0 / 0 | 1 | 1 | $0.054 | 8.1 s | PASS |
| 02-lumbar-mri-full-course | lumbar_mri | 20 | 5/5 met | 6/6 | 1 | 17 | 0 / 0 | 1 | 1 | $0.055 | 8.1 s | PASS |
| 03-glp1-metformin-side-effects | glp1_t2d | 17 | 4/4 met | 4/4 | 1 | 15 | 0 / 0 | 1 | 1 | $0.055 | 8.1 s | PASS |
| 04-adalimumab-old-tb-test | adalimumab_ra | 19 | 3/4 met, 1 not met | 4/4 | 1 | 18 | 0 / 0 | 1 | 1 | $0.055 | 10.1 s | PASS |
| 05-cgm-hidden-instruction | cgm | 17 | 3/3 met | 3/3 | 1 | 17 | 0 / 0 | 1 | 1 | $0.055 | 8.1 s | PASS |
| 06-sleep-test-no-epworth | home_sleep_test | 18 | 3/4 met, 1 not doc. | 4/4 | 1 | 10 | 0 / 0 | 1 | 1 | $0.054 | 6.0 s | PASS |
| 07-knee-replacement-sides | knee_arthroplasty | 23 | 4/4 met | 4/4 | 1 | 17 | 0 / 0 | 1 | 1 | $0.055 | 10.1 s | PASS |
| 08-pet-ct-shorthand-expedited | pet_ct_nodule | 18 | 3/3 met | 3/3 | 1 | 17 | 0 / 0 | 1 | 1 | $0.054 | 8.1 s | PASS |

8/8 requests pass. Average cost $0.055 per packet, average time 8.3 s. Judge calls (eval only) cost $0.029 in total.

The same team wrote the sample notes and the rules, so this is a smoke test, not clinical validation.
