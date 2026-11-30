"""Tests how the pipeline handles Sentinel-2's offset, and its check for impossible values (offline).
Run as in test_pdf_report.py."""
import json
from datetime import date, datetime, timezone
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
import rasterio
from affine import Affine
from odc.geo.geobox import GeoBox
from rasterio.enums import Resampling

from backend.mining.services.pdf_report import build_pdf_report
from core.models.mining import ingestion, radiometry, validation
from core.models.mining.radiometry import UnusableImage, find_radiometry

DEMO = Path(__file__).resolve().parents[3] / "demo" / "mining" / "gevra_2021_2024"
LABEL, VERSION = "earthsearch:boa_offset_applied", "s2:processing_baseline"
SIZE = 40


def blue(darkest):
    return lambda _link: np.full((50, 50), darkest, "uint16")


def never(_link):
    raise AssertionError("the file didn't need to be read")


# ---------------------------------------------------------------- deciding the offset

@pytest.mark.parametrize("catalog, label, version, offset, decided_by", [
    ("earth-search", True, "05.13", 0.0, "catalogue label"),
    ("earth-search", True, "05.00", 0.0, "catalogue label"),
    ("earth-search", False, "03.01", 0.0, "processing version"),  # it never had the offset
    ("planetary-computer", None, "02.12", 0.0, "processing version"),
    ("planetary-computer", None, "04.00", -0.1, "processing version"),
    ("planetary-computer", None, "05.13", -0.1, "processing version"),
])
def test_clear_cases_are_decided_without_reading_the_file(catalog, label, version, offset, decided_by):
    found = find_radiometry({LABEL: label, VERSION: version}, catalog, "link", never)
    assert (found.scale, found.offset, found.decided_by) == (1e-4, offset, decided_by)


@pytest.mark.parametrize("label", [False, None, "true"])
def test_without_a_clear_label_dark_values_must_prove_the_offset_was_removed(label):
    found = find_radiometry({LABEL: label, VERSION: "05.11"}, "earth-search", "link", blue(208))  # the image that was wrong
    assert (found.offset, found.decided_by, found.dark_value) == (0.0, "image file", 208)
    assert found.evidence() == {"decided_by": "image file", "label": label, "dark_value": 208}


@pytest.mark.parametrize("darkest", [800, 1032, 1230, 2029, 2711])  # these can mean either, as real images showed
def test_an_unclear_offset_is_never_guessed(darkest):
    with pytest.raises(UnusableImage, match="isn't clear"):
        find_radiometry({LABEL: False, VERSION: "04.00"}, "earth-search", "link", blue(darkest))


@pytest.mark.parametrize("version", [None, "", "unknown"])
def test_an_unknown_processing_version_is_never_guessed(version):
    for catalog in ("earth-search", "planetary-computer"):
        with pytest.raises(UnusableImage, match="processing version"):
            find_radiometry({LABEL: False, VERSION: version}, catalog, "link", never)
    with pytest.raises(UnusableImage, match="processing version"):
        find_radiometry({}, "planetary-computer", "link", never)


def test_an_empty_file_or_failed_read_is_not_treated_as_dark():
    with pytest.raises(UnusableImage, match="empty"):
        find_radiometry({LABEL: False, VERSION: "05.11"}, "earth-search", "link", blue(0))

    def broken(_link):
        raise OSError("network")
    with pytest.raises(OSError):  # the pipeline then tries another image
        find_radiometry({LABEL: False, VERSION: "05.11"}, "earth-search", "link", broken)


def test_the_smallest_copy_of_the_whole_file_is_read(tmp_path):
    path = str(tmp_path / "blue.tif")
    pixels = np.full((1, 1024, 1024), 500, "uint16")
    with rasterio.open(path, "w", driver="GTiff", width=1024, height=1024, count=1, dtype="uint16", tiled=True,
                       blockxsize=256, blockysize=256, crs="EPSG:32645", transform=Affine(10, 0, 435000, 0, -10, 2635000)) as out:
        out.write(pixels)
        out.build_overviews([2, 4, 8], Resampling.nearest)
    assert radiometry.read_overview(path).shape == (128, 128)
    assert radiometry.dark_value(radiometry.read_overview(path)) == 500


# ---------------------------------------------------------------- impossible values

def bands(value):
    return {name: np.full((SIZE, SIZE), value, "float32") for name in ingestion.BANDS}


def test_only_clear_land_inside_the_area_with_data_is_counted():
    reflectance, scl, inside = bands(0.05), np.full((SIZE, SIZE), 4), np.ones((SIZE, SIZE), bool)
    reflectance["red"][:10] = -0.01  # a quarter of the area
    assert radiometry.impossible_pct(reflectance, scl, inside) == 25
    reflectance["blue"][:10] = 0  # the same pixels are only counted once
    assert radiometry.impossible_pct(reflectance, scl, inside) == 25
    scl[:10] = 6  # water can be below zero
    assert radiometry.impossible_pct(reflectance, scl, inside) == 0
    scl[:10], inside[:10] = 5, False
    assert radiometry.impossible_pct(reflectance, scl, inside) == 0
    inside[:10] = True
    reflectance["green"][:10] = np.nan
    assert radiometry.impossible_pct(reflectance, scl, inside) == 0


def test_dark_infrared_is_allowed_and_too_little_land_is_not_measured():
    reflectance, scl, inside = bands(0.05), np.full((SIZE, SIZE), 4), np.ones((SIZE, SIZE), bool)
    reflectance["swir2"][:] = -0.01
    assert radiometry.impossible_pct(reflectance, scl, inside) == 0
    scl[:] = 6
    scl.flat[:radiometry.MIN_LAND_PIXELS - 1] = 4
    assert radiometry.impossible_pct(reflectance, scl, inside) is None


# ---------------------------------------------------------------- loading images

def make_item(name="IMAGE", label=False, version="05.11"):
    assets = {asset: SimpleNamespace(href=f"https://example.com/{name}/{asset}.tif")
              for catalog in ingestion.CATALOGS.values() for asset in catalog["assets"].values()}
    return SimpleNamespace(id=name, assets=assets, properties={LABEL: label, VERSION: version, "eo:cloud_cover": 1},
                           datetime=datetime(2024, 12, 10, tzinfo=timezone.utc))


@pytest.fixture
def files(monkeypatch):
    """Stands in for the images' files. `raw` is each band's file value, and `dark` the whole image's darkest blue."""
    state = SimpleNamespace(raw={"blue": 600, "green": 800, "red": 640, "nir": 2400, "swir1": 1700, "swir2": 900}, dark=208, loaded=[])

    class Data(dict):
        def isel(self, **_):
            return self

    def load(items, bands, **_):
        state.loaded.append(items[0].id)
        catalog = next(c for c in ingestion.CATALOGS.values() if list(c["assets"].values()) == bands)
        return Data({asset: SimpleNamespace(values=np.full((SIZE, SIZE), 4 if name == "scl" else state.raw[name], "uint16"))
                     for name, asset in catalog["assets"].items()})

    monkeypatch.setattr(ingestion.odc.stac, "load", load)
    monkeypatch.setattr(ingestion, "find_radiometry",
                        lambda properties, catalog, link: find_radiometry(properties, catalog, link, blue(state.dark)))
    return state


GRID = GeoBox((SIZE, SIZE), Affine(10, 0, 435000, 0, -10, 2635000), "EPSG:32645")
INSIDE = np.ones((SIZE, SIZE), bool)


def load(item, catalog="earth-search"):
    return ingestion.load_scene(item, catalog, GRID, INSIDE, "baseline")


@pytest.mark.parametrize("label", [True, False])
def test_a_wrong_label_gives_the_same_values_as_the_right_one(files, label):
    scene = load(make_item(label=label))
    assert scene.bands["red"][0, 0] == pytest.approx(0.064)
    ndvi = (scene.bands["nir"] - scene.bands["red"]) / (scene.bands["nir"] + scene.bands["red"])
    assert ndvi[0, 0] == pytest.approx(0.5789, abs=1e-3)  # it was 1.0 with the offset removed twice
    assert scene.metadata["reflectance_offset"] == 0
    assert scene.metadata["offset_check"]["decided_by"] == ("catalogue label" if label else "image file")
    assert scene.metadata["offset_check"]["label"] is label
    assert scene.metadata["impossible_land_pct"] == 0
    json.dumps(scene.metadata)  # it's part of the sealed evidence


def test_microsofts_offset_is_still_removed_once(files):
    files.raw = {name: value + 1000 for name, value in files.raw.items()}
    scene = load(make_item(label=None), "planetary-computer")
    assert scene.bands["red"][0, 0] == pytest.approx(0.064)
    assert scene.metadata["reflectance_offset"] == -0.1


def test_impossible_values_are_found_before_they_are_hidden(files):
    with pytest.raises(UnusableImage, match="100.0% of its clear land"):  # Microsoft's files without the offset, so it's removed twice
        load(make_item(label=None), "planetary-computer")


def test_an_unclear_image_is_skipped_before_its_bands_are_downloaded(files):
    files.dark = 1300
    with pytest.raises(UnusableImage):
        load(make_item())
    assert files.loaded == []


def acquire(monkeypatch, found):
    monkeypatch.setattr(ingestion, "search_candidates", lambda catalog, *_: found.get(catalog, []))
    return ingestion.acquire_scene("baseline", None, date(2022, 2, 14), GRID, INSIDE, window_days=15, max_cloud=20, max_aoi_cloud_pct=20)


def test_the_next_image_is_used_after_an_unclear_one(files, monkeypatch):
    files.dark = 1300
    scene = acquire(monkeypatch, {"earth-search": [make_item("UNCLEAR"), make_item("CLEAR", label=True)]})
    assert scene.metadata["scene_id"] == "CLEAR" and files.loaded == ["CLEAR"]


def test_microsofts_catalogue_is_used_if_every_earth_search_image_is_unclear(files, monkeypatch):
    files.dark = 1300
    files.raw = {name: value + 1000 for name, value in files.raw.items()}
    scene = acquire(monkeypatch, {"earth-search": [make_item("UNCLEAR")], "planetary-computer": [make_item("MICROSOFT", label=None)]})
    assert (scene.metadata["scene_id"], scene.metadata["catalog"]) == ("MICROSOFT", "planetary-computer")


def test_the_analysis_fails_with_a_reason_if_no_image_can_be_trusted(files, monkeypatch):
    files.dark = 1300
    with pytest.raises(RuntimeError, match="skipped, because its offset isn't clear"):
        acquire(monkeypatch, {"earth-search": [make_item("UNCLEAR")]})


# ---------------------------------------------------------------- the grade and report

def grade(**impossible):
    """The grade when everything else is perfect."""
    return validation.reliability_grade([100, 100], 0.997, 0, 0.03, validation.reflectance_check(impossible))


def test_impossible_values_always_give_a_low_grade():
    assert grade(baseline=0.0, target=8.3) == ("HIGH", [])
    assert grade(baseline=20.0, target=0.0) == ("HIGH", [])
    assert grade(baseline=96.94, target=0.0) == ("LOW", ["impossible reflectance on clear land: baseline 96.9%"])  # it was HIGH
    assert grade(baseline=96.94, target=None)[0] == "LOW"


def test_a_check_that_could_not_be_measured_is_stated_and_never_high():
    for impossible in ({"baseline": None, "target": 0.0}, {"baseline": None, "target": None}):
        result, reasons = grade(**impossible)
        assert result == "MEDIUM"
        assert "NOT_MEASURED" in reasons[0] and "baseline" in reasons[0]
    assert validation.reliability_grade([50], 0.5, 90, 3, validation.reflectance_check({"target": None}))[0] == "LOW"


def test_the_full_audit_includes_the_check():
    rng = np.random.default_rng(1)
    nir = rng.random((SIZE, SIZE))
    scene = lambda pct: SimpleNamespace(valid=INSIDE, aoi_mask=INSIDE, bands={"nir": nir}, resolution=10, metadata={"impossible_land_pct": pct})  # noqa: E731
    sure = {label: {"confidence": np.full((SIZE, SIZE), 0.997)} for label in ("baseline", "target")}
    audit, _ = validation.run_validation({"baseline": scene(96.94), "target": scene(0.0)}, sure)
    assert audit["evidence_reliability_grade"] == "LOW"
    assert audit["qa_checks"]["reflectance"]["pass"] is False
    assert audit["grade_reasons"] != ["all QA checks passed"]
    audit, _ = validation.run_validation({"baseline": scene(0.0), "target": scene(0.0)}, sure)
    assert (audit["evidence_reliability_grade"], audit["grade_reasons"]) == ("HIGH", ["all QA checks passed"])


@pytest.mark.parametrize("impossible", [{"baseline": 96.94, "target": 0.0}, {"target": None}, None])
def test_the_pdf_shows_the_check_and_still_builds_without_it(tmp_path, monkeypatch, impossible):
    from backend.mining.services import pdf_report
    package = json.loads((DEMO / "evidence_package.json").read_text(encoding="utf-8"))
    if impossible:
        package["outputs"]["validation_audit"]["qa_checks"]["reflectance"] = validation.reflectance_check(impossible)
    tables = []
    real = pdf_report._table
    monkeypatch.setattr(pdf_report, "_table", lambda rows, *args, **kwargs: tables.append(rows) or real(rows, *args, **kwargs))
    out = tmp_path / "report.pdf"
    build_pdf_report(package, DEMO, out)
    assert out.read_bytes().startswith(b"%PDF-")
    rows = [row[1:] for rows in tables for row in rows if str(row[0]).startswith("Impossible values")]
    assert rows == ([] if impossible is None else [["96.94% (FAIL)", "0.00% (PASS)"]] if "baseline" in impossible else [["n/a", "NOT MEASURED"]])
