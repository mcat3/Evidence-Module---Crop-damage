# Agri tasks

## 1. Don't trust Earth Search's offset label

**Status:** not started. Logged on 2026-11-30. **Priority:** high, because it could make crop-loss evidence wrong.

**Problem:** from processing version 04.00, ESA adds 1000 to every Sentinel-2 file value, and it must be removed exactly once. Earth Search has usually removed it already, and says so in `earthsearch:boa_offset_applied`. That label can wrongly say False. `EarthSearchS2Ingestor._scale_offset` in `core/models/agri/pipelines/ingestion/sentinel2.py` then uses the file's listed offset, or ESA's rule, which can remove it again. Dark bands then become 0 or negative, and NDVI gets far too high, as happened in a mining analysis (`ac306f1b`).

**Evidence (2026-11-30):** 102 Earth Search images (04.00 or later) not labelled "removed" were compared with Microsoft's copies.

| Image date | Offset still there | Already removed |
|---|---|---|
| February 2022 | 20 | 0 |
| 12 March 2022 onwards | 0 | 82 |

So the label can't be trusted when it's False or missing, but always ignoring it is wrong too. Brightness alone can't settle it either: bright deserts without the offset can look like images that still have it.

**It isn't known whether any agri results are affected.** Nothing in agri has been checked or changed.

- [ ] **Check first, without changing anything:** look at the images used by the 5 saved assessments, including the `beed` and `beed_town` demos. Record each one's catalogue, label, processing version and offset used, then compare it with Microsoft's copy of the same image. Match them by satellite, start time and tile in `s2:product_uri`, because the catalogues give different times for the same image.
- [ ] Check whether any Sentinel-2 images were used for the calibration data. Its optical values are meant to be simulated, so confirm that. If real ones were affected, the calibration and model may need rebuilding.
- [ ] **Show the user the results, and get their OK before changing anything.**
- [ ] Use the same rule as mining (`core/models/mining/radiometry.py`): skip an image unless its offset is known, and never guess. Agri's Docker images already include it, because they copy all of `core`. Consider moving it somewhere shared, so both apps use one version.
- [ ] Check for impossible values before they're limited or masked. Test the limit on farmland first: mining's 20% was set using mines, forests and deserts. If an image can't be checked, report `NOT_MEASURED` with a reason code.
- [ ] Replace the last check in `test_earth_search_boa_offset_not_applied_twice` (`core/models/agri/tests/test_pipeline.py`). It expects -0.1 whenever the label is False. Test right, wrong, missing and unclear labels, Microsoft's files, and images from before 04.00.
- [ ] Record how the offset was decided in the signed evidence.
- [ ] If any assessments are affected, ask the user before running them again. Keep the originals and their evidence unchanged. A match would return the old result, so use `force_recompute`, which records the assessment it replaces.
