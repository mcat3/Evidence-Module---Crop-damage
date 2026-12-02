# Agriculture tasks

## 1. Don't trust Earth Search's offset label

**Status:** done 2026-12-03, with the user's OK: no saved result was affected, and future images use Mining's rule. Logged on 2026-11-30. **Priority:** high, because it could make crop-loss evidence wrong.

**Problem:** from processing version 04.00, ESA adds 1000 to every Sentinel-2 file value, and it must be removed exactly once. Earth Search has usually removed it already, and says so in `earthsearch:boa_offset_applied`. That label can wrongly say False. `EarthSearchS2Ingestor._scale_offset` in `core/models/agri/pipelines/ingestion/sentinel2.py` then uses the file's listed offset, or ESA's rule, which can remove it again. Dark bands then become 0 or negative, and NDVI gets far too high, as happened in a mining analysis (`ac306f1b`).

**Evidence (2026-11-30):** 102 Earth Search images (04.00 or later) not labelled "removed" were compared with Microsoft's copies.

| Image date | Offset still there | Already removed |
|---|---|---|
| February 2022 | 20 | 0 |
| 12 March 2022 onwards | 0 | 82 |

So the label can't be trusted when it's False or missing, but always ignoring it is wrong too. Brightness alone can't settle it either: bright deserts without the offset can look like images that still have it.

**Checked on 2026-12-03: no saved agriculture result is affected.** Nothing in agriculture's code was changed.

- [x] **Check first, without changing anything.** The 6 finished assessments (the `beed` and `beed_town` demos, and 4 API jobs: `30b3f978`, `f712f84a`, `cc1c693c`, `5eea4dbd`) used 6 Sentinel-2 images, all from Earth Search, all processing version 05.09. Every one is labelled `earthsearch:boa_offset_applied: true`, so agri subtracted nothing (its listed offset is -0.1, which agri rightly ignored). Compared with Microsoft's copies, matched by tile and date (Microsoft's are reprocessed versions, 05.10 from 2024, so `s2:product_uri` differs), Earth Search's red and blue values are 1000 lower in the 4 clear images (diff 992–1002) and 820–945 lower in the 2 hazy ones (`S2B_43QEB_20230730`, `S2B_43QEB_20230623`; reprocessing changed them a little). So the offset was removed exactly once everywhere, and the label was right.

  | Image | Used by | Label | Offset agriculture applied | Microsoft − Earth Search (red) |
  |---|---|---|---|---|
  | S2B_43QEA_20230911 | beed demo (target) | true | 0 | 995 |
  | S2B_43QEB_20230901 | beed_town (target), 5eea4dbd (target) | true | 0 | 1001 |
  | S2B_43QCC_20230911 | 30b3f978, f712f84a (target) | true | 0 | 994 |
  | S2B_43QEB_20230918 | cc1c693c (target) | true | 0 | 996.5 |
  | S2B_43QEB_20230730 | cc1c693c (baseline) | true | 0 | 928.5 |
  | S2B_43QEB_20230623 | 5eea4dbd (baseline) | true | 0 | 943.5 |
- [x] Calibration: its optical and SAR values are simulated (`calibration.py`), anchored to the Beed demo's real values from `S2B_43QEA_20230911`, which is one of the images confirmed above. Nothing to rebuild.
- [x] **Shown to the user (2026-12-03).** The risk that was left was for future images labelled `false` or with no label: agriculture would have subtracted the listed -0.1, which Mining found can remove the offset twice. The user said to go ahead, and the steps below were done the same day.
- [x] Use the same rule as mining (`core/models/mining/radiometry.py`): skip an image unless its offset is known, and never guess. Agriculture's Docker images already include it, because they copy all of `core`. Consider moving it somewhere shared, so both apps use one version.
- [x] Check for impossible values before they're limited or masked. Test the limit on farmland first: mining's 20% was set using mines, forests and deserts. If an image can't be checked, report `NOT_MEASURED` with a reason code.
- [x] Replace the last check in `test_earth_search_boa_offset_not_applied_twice` (`core/models/agri/tests/test_pipeline.py`). It expects -0.1 whenever the label is False. Test right, wrong, missing and unclear labels, Microsoft's files, and images from before 04.00.
- [x] Record how the offset was decided in the signed evidence.
- [x] If any assessments are affected, ask the user before running them again. Keep the originals and their evidence unchanged. A match would return the old result, so use `force_recompute`, which records the assessment it replaces.

**Done (2026-12-03):**
- `core/models/agri/pipelines/ingestion/sentinel2.py` imports Mining's `find_radiometry` and `impossible_pct` from `core/models/mining/radiometry.py`, so there's one version of the rule. Agriculture's images copy all of `core`. Mining's image doesn't copy agri, so the rule stays in Mining's folder.
- A clear scene whose offset can't be decided, or whose visible bands are over 20% impossible on clear land, is skipped with its reason in `candidates_evaluated`, and the next clear scene is tried. If every clear one is skipped, the result is NOT MEASURED with `RADIOMETRY_UNVERIFIED`, and Microsoft's copies are tried next, because their offset is known from the processing version.
- The 20% limit, tested on farmland: with the offset decided correctly, 0% of clear land pixels were impossible in all 8 images the saved parcels use. Removed twice, it was 79–100% on farm parcels and 37.5% on the built-up town control. The new reader picks exactly the same images as before.
- Each Sentinel-2 image's evidence has `radiometry`: the offset, `decided_by`, `catalogue_label` (`"missing"`, never null), `darkest_blue_p1` when the file decided, and the impossible % with its limit. The dossier and the site's Sensor acquisitions show it. Older assessments don't have it.
- Tests: 8 in `core/models/agri/tests/test_pipeline.py` (right, wrong and missing labels, unclear offset, next scene, Microsoft, before 04.00, impossible values, fallback), one in `backend/tests/test_api.py` (dossier), one browser test.
- No assessment needed running again, so none was.
