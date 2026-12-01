"""Tests spectral indices, using small band files made here (offline). Run as in test_pdf_report.py."""
import io
import uuid
from types import SimpleNamespace

import numpy as np
import pytest
import rasterio
from fastapi.testclient import TestClient
from PIL import Image
from rasterio.transform import from_origin
from rasterio.warp import transform
from shapely.geometry import shape

from backend.mining.app import cropper, db, indices, visualize
from backend.mining.app.main import app
from core.models.mining import radiometry

client = TestClient(app)
catalogue_cache = visualize.catalogue_scene  # some tests replace it
CRS, LEFT, TOP, METRES = "EPSG:32645", 435000, 2635000, 6000
AREA_ID, JOB_ID = uuid.uuid4(), uuid.uuid4()
FOLDER = "https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/44/Q/PK/2024/2/S2B_44QPK_20240229_0_L2A"

# Typical reflectance of healthy plants.
PLANTS = {"B01": 0.03, "B02": 0.04, "B03": 0.08, "B04": 0.05, "B05": 0.12, "B06": 0.3, "B07": 0.38, "B08": 0.4, "B8A": 0.42,
          "B11": 0.2, "B12": 0.1}


def lonlat(x, y):
    lon, lat = transform(CRS, "EPSG:4326", [LEFT + x * METRES], [TOP - y * METRES])
    return [lon[0], lat[0]]


def polygon(*points):
    return {"type": "Polygon", "coordinates": [[lonlat(*point) for point in (*points, points[0])]]}


def rectangle(left, top, right, bottom):
    """Straight on the map, like one drawn in the app. `polygon` follows the files' grid, which is slightly rotated."""
    (west, north), (east, south) = lonlat(left, top), lonlat(right, bottom)
    return {"type": "Polygon", "coordinates": [[[west, south], [east, south], [east, north], [west, north], [west, south]]]}


SQUARE = polygon((0.2, 0.2), (0.8, 0.2), (0.8, 0.8), (0.2, 0.8))
TRIANGLE = polygon((0.2, 0.8), (0.8, 0.8), (0.5, 0.2))


def make_bands(folder, offset, reflectance=PLANTS, gap=None):
    """One file for each band, at its real pixel size. The left half of the `gap` band has no data."""
    files = {}
    for band, value in reflectance.items():
        pixel = 60 if band == "B01" else 10 if band in ("B02", "B03", "B04", "B08") else 20
        size = METRES // pixel
        pixels = np.full((1, size, size), round((value - offset) / visualize.SCALE), "uint16")
        if band == gap:
            pixels[:, :, :size // 2] = 0
        files[band] = str(folder / f"{band}.tif")
        with rasterio.open(files[band], "w", driver="GTiff", width=size, height=size, count=1, dtype="uint16", crs=CRS,
                           nodata=0, transform=from_origin(LEFT, TOP, pixel, pixel)) as out:
            out.write(pixels)
    return files


@pytest.fixture(autouse=True)
def empty_caches(monkeypatch):
    monkeypatch.setattr(visualize, "_cache", visualize.BandCache(visualize.MAX_CACHE_BYTES))
    catalogue_cache.cache_clear()
    visualize.offset_removed.cache_clear()


def scene(tmp_path, offset=0.0, **options):
    return visualize.Scene("test", make_bands(tmp_path, offset, **options), offset, signed=False)


def pixels(png):
    return np.asarray(Image.open(io.BytesIO(png)))


# ---------------------------------------------------------------- the indices

def test_every_index_has_its_own_id_and_lists_every_band_it_uses():
    assert len(indices.BY_ID) == len(indices.INDICES) == 54
    assert len({index.name for index in indices.INDICES}) == 54
    for index in indices.INDICES:
        bands = {band: np.array([PLANTS[band]]) for band in index.bands}  # a KeyError means one is missing
        result = indices.values(index, bands)
        assert np.isfinite(result).all(), index.name
        assert index.low < index.high and index.scale in indices.SCALES


@pytest.mark.parametrize("name, expected", [
    ("ndvi", 0.35 / 0.45), ("evi", 2.5 * 0.35 / (0.4 + 0.3 - 0.3 + 1)), ("evi2", 2.4 * 0.35 / 1.45),
    ("evi2-2", 2.5 * 0.35 / (0.4 + 0.12 + 1)), ("savi", 1.5 * 0.35 / 0.95), ("osavi", 0.35 / 0.61),
    ("msavi2", (1.8 - (1.8 ** 2 - 8 * 0.35) ** 0.5) / 2), ("arvi", 0.34 / 0.46), ("vari", 0.03 / 0.09),
    ("sr", 8), ("grvi", 5), ("gci", 4), ("reci", 0.4 / 0.12 - 1), ("cvi", 0.4 * 0.05 / 0.0064),
    ("ndre", 0.28 / 0.52), ("rendvi", 0.18 / 0.42), ("ccci", (0.28 / 0.52) / (0.35 / 0.45)), ("wdrvi", (0.04 - 0.05) / 0.09),
    ("mcari", (0.07 - 0.2 * 0.04) * 2.4), ("tcari", 3 * (0.07 - 0.2 * 0.04 * 2.4)), ("sipi", 0.37 / 0.35), ("psri", 0.01 / 0.3),
    ("reip", 705 + 35 * (0.215 - 0.12) / 0.18), ("ari", 12.5 - 1 / 0.12), ("ari2", 0.4 * (12.5 - 1 / 0.12)),
    ("cri1", 12.5), ("cri2", 25 - 1 / 0.12), ("ndmi", 0.2 / 0.6), ("ndwi", 0.22 / 0.62), ("msi", 0.5), ("nbri", 0.6),
    ("nmdi-veg", 0.32 / 0.52), ("nmdi-soil", 0.32 / 0.52), ("ndwi-green", -0.32 / 0.48), ("mndwi", -0.12 / 0.28),
    ("ndti", -0.03 / 0.13), ("ndci", 0.07 / 0.17), ("ioi", 1.25), ("fmi", 0.5), ("cmi", 2), ("ndbi", -0.2 / 0.6),
    ("osi", 3.25), ("si", 0.002 ** 0.5), ("tvi", (0.35 / 0.45 + 0.5) ** 0.5), ("rdvi", 0.35 / 0.45 ** 0.5),
    ("fai", 0.4 - (0.05 + 0.15 * 177 / 945)), ("mtvi", 1.2 * (1.2 * 0.32 + 2.5 * 0.03)), ("gndvi", 0.32 / 0.48),
    ("nddi", (0.35 / 0.45 - 0.2 / 0.6) / (0.35 / 0.45 + 0.2 / 0.6)), ("rededge2", 0.07 / 0.17), ("ndsi", -0.12 / 0.28),
    ("gemi", 0.7408)])
def test_indices_match_values_worked_out_by_hand(name, expected):
    if name == "gemi":
        eta = (2 * (0.16 - 0.0025) + 0.6 + 0.025) / 0.95
        expected = eta * (1 - 0.25 * eta) - (0.05 - 0.125) / 0.95
    result = indices.values(indices.BY_ID[name], {band: np.array([value]) for band, value in PLANTS.items()})
    assert result[0] == pytest.approx(expected, abs=1e-6)


def test_mcari2_and_mtvi2_are_the_same_formula_written_differently():
    bands = {band: np.random.default_rng(1).uniform(0.02, 0.5, 200) for band in indices.BANDS}
    first, second = (indices.values(indices.BY_ID[name], bands) for name in ("mcari2", "mtvi2"))
    np.testing.assert_allclose(first, second)


def test_values_that_cannot_be_calculated_are_nan_and_never_infinite():
    nothing = {band: np.zeros(1) for band in indices.BANDS}
    for index in indices.INDICES:
        assert not np.isinf(indices.values(index, nothing)).any(), index.name
    assert np.isnan(indices.values(indices.BY_ID["ndvi"], nothing)).all()


def test_colours_follow_the_scale_and_stop_at_its_ends():
    index = indices.BY_ID["ndmi"]  # -0.5 to 0.5, red to blue with grey at zero
    colours = indices.colour(index, np.array([[-9, -0.5, 0, 0.5, 9]]))[:, 0].T
    stops = [tuple(int(stop[i:i + 2], 16) for i in (1, 3, 5)) for stop in indices.SCALES["red-blue"]]
    assert [tuple(map(int, colour)) for colour in colours] == [stops[0], stops[0], stops[2], stops[4], stops[4]]


def test_scales_with_a_grey_middle_have_zero_in_the_middle():
    for index in indices.INDICES:
        if index.scale in ("red-blue", "blue-red"):
            assert index.low == -index.high, index.name


# ---------------------------------------------------------------- reading bands

@pytest.mark.parametrize("offset", [0.0, -0.1])
def test_the_offset_is_removed_before_calculating(tmp_path, offset):
    found, visible = visualize.read_reflectance(scene(tmp_path, offset), SQUARE, 300, 300, list(indices.BANDS))
    for band, value in PLANTS.items():
        assert found[band][visible].mean() == pytest.approx(value, abs=1e-4)
    png = pixels(visualize.draw(indices.BY_ID["ndvi"], scene(tmp_path, offset), SQUARE))
    expected = indices.colour(indices.BY_ID["ndvi"], np.array([[0.35 / 0.45]]))[:, 0, 0]
    assert np.abs(png[png.shape[0] // 2, png.shape[1] // 2, :3].astype(int) - expected).max() <= 1


def test_everything_outside_the_outline_or_without_every_band_is_transparent_and_blank(tmp_path):
    result = pixels(visualize.draw(indices.BY_ID["ndmi"], scene(tmp_path), TRIANGLE))
    assert (result[..., 3] > 0).mean() == pytest.approx(0.5, abs=0.02)
    assert not result[result[..., 3] == 0].any()

    (tmp_path / "gap").mkdir()
    gap = visualize.Scene("gap", make_bands(tmp_path / "gap", 0, gap="B11"), 0, signed=False)
    half = pixels(visualize.draw(indices.BY_ID["ndmi"], gap, SQUARE))
    assert (half[..., 3] > 0).mean() == pytest.approx(0.5, abs=0.03)
    assert (pixels(visualize.draw(indices.BY_ID["ndvi"], gap, SQUARE))[..., 3] > 0).mean() > 0.95  # doesn't use B11


def test_an_area_the_image_does_not_cover_is_reported(tmp_path):
    with pytest.raises(cropper.NoData):
        visualize.draw(indices.BY_ID["ndvi"], scene(tmp_path), polygon((3, 3), (3.2, 3), (3.2, 3.2)))


def test_previews_show_every_index_in_order(tmp_path):
    wide = polygon((0.2, 0.4), (0.8, 0.4), (0.8, 0.6), (0.2, 0.6))
    result = pixels(visualize.draw_previews(scene(tmp_path), wide))
    size, columns = visualize.PREVIEW_PX, visualize.PREVIEW_COLUMNS
    assert result.shape == (7 * size, columns * size, 4)
    for number, index in enumerate(indices.INDICES):
        row, column = divmod(number, columns)
        cell = result[row * size:(row + 1) * size, column * size:(column + 1) * size]
        value = indices.values(index, {band: np.array([[v]], "float32") for band, v in PLANTS.items()})
        assert np.abs(cell[size // 2, size // 2, :3].astype(int) - indices.colour(index, value)[:, 0, 0]).max() <= 2, index.name
    assert not result[6 * size:, 6 * size:].any()  # unused cells


@pytest.mark.parametrize("area", [
    rectangle(0.2, 0.4, 0.8, 0.6), rectangle(0.4, 0.2, 0.6, 0.8), rectangle(0.3, 0.3, 0.7, 0.7),
    rectangle(0.1, 0.5, 0.9, 0.53)], ids=["wide", "tall", "square", "very long and thin"])
def test_previews_fill_their_frame_whatever_the_areas_shape(tmp_path, area):
    size = visualize.PREVIEW_PX
    assert pixels(visualize.draw_previews(scene(tmp_path), area))[:size, :size, 3].all()


def test_previews_only_read_the_part_they_show(tmp_path, monkeypatch):
    reads = []
    real = visualize.read_band
    monkeypatch.setattr(visualize, "read_band", lambda link, area, *size: reads.append((link[-7:-4], shape(area).bounds, size)) or real(link, area, *size))
    long = rectangle(0.1, 0.5, 0.9, 0.6)
    width, height = visualize.crop_size("sentinel-2", long)
    visualize.draw_previews(scene(tmp_path), long)
    assert sorted(band for band, _, _ in reads) == sorted(indices.BANDS)  # each once
    assert {size for _, _, size in reads} == {(visualize.PREVIEW_PX, visualize.PREVIEW_PX)}
    (west, _, east, _), (left, _, right, _) = shape(long).bounds, reads[0][1]
    assert (right - left) / (east - west) == pytest.approx(height / width, rel=0.02)
    assert (left + right) / 2 == pytest.approx((west + east) / 2, abs=(east - west) / 100)


def test_previews_skip_parts_with_no_data(tmp_path):
    made = scene(tmp_path, gap="B01")  # nothing in the left half
    for left in (0.1, 0.3):  # none of the middle has data, then about half of it
        cell = pixels(visualize.draw_previews(made, rectangle(left, 0.4, 0.75, 0.6)))[:visualize.PREVIEW_PX, :visualize.PREVIEW_PX, 3]
        assert (cell > 0).mean() > 0.9
    with pytest.raises(cropper.NoData):
        visualize.draw_previews(made, rectangle(0.1, 0.4, 0.4, 0.5))


def test_previews_show_a_full_part_near_the_middle():
    full = np.ones((10, 50), bool)
    assert visualize.preview_start(full) == visualize.preview_start(full.T) == visualize.preview_start(np.ones((9, 9), bool)) == 0.5
    ends = full.copy()
    ends[:, 12:45] = False  # like a C shape: the middle is empty, and the left end has the most
    assert visualize.preview_start(ends) == visualize.preview_start(ends.T) == 2 / 40


def test_previews_use_the_right_end_of_a_tall_area():
    # A keyhole shape, with its wide part at the top.
    area = polygon((0.4, 0.2), (0.6, 0.2), (0.6, 0.4), (0.51, 0.4), (0.51, 0.8), (0.49, 0.8), (0.49, 0.4), (0.4, 0.4))
    _, south, _, north = shape(area).bounds
    _, bottom, _, top = shape(visualize.preview_frame(area, cropper.inside(area, 43, 128))).bounds
    assert (bottom + top) / 2 > (south + north) / 2 + (north - south) / 5


def test_previews_never_show_anything_outside_the_outline(tmp_path):
    size = visualize.PREVIEW_PX
    cell = pixels(visualize.draw_previews(scene(tmp_path), TRIANGLE))[:size, :size]
    assert not cell[4, 4].any() and not cell[4, -4].any()  # beside its point
    assert cell[-size // 4, size // 2, 3] == 255


def test_bands_are_only_read_once_until_the_cache_is_full(tmp_path, monkeypatch):
    reads = []
    real = visualize.read_band
    monkeypatch.setattr(visualize, "read_band", lambda link, *args: reads.append(link[-7:-4]) or real(link, *args))
    made = scene(tmp_path)
    visualize.draw(indices.BY_ID["ndvi"], made, SQUARE)
    visualize.draw(indices.BY_ID["evi"], made, SQUARE)
    assert sorted(reads) == ["B02", "B04", "B08"]
    visualize.draw(indices.BY_ID["ndvi"], made, TRIANGLE)  # another area needs its own pixels
    assert len(reads) == 5

    cache = visualize.BandCache(100)
    for key in range(5):
        cache.get((key,), lambda: np.zeros(40, "uint8"))
    assert list(cache.bands) == [(3,), (4,)] and cache.size == 80


# ---------------------------------------------------------------- finding the files

def catalogue_item(version="05.13", host="sentinel2l2a01.blob.core.windows.net"):
    assets = {band: SimpleNamespace(href=f"https://{host}/{band}.tif") for band in indices.BANDS}
    return SimpleNamespace(assets=assets, properties={"s2:processing_baseline": version} if version else {})


@pytest.mark.parametrize("version, offset", [("02.14", 0), ("03.01", 0), ("04.00", -0.1), ("05.13", -0.1)])
def test_the_catalogues_offset_depends_on_the_processing_version(monkeypatch, version, offset):
    monkeypatch.setattr(cropper, "find_item", lambda *_: catalogue_item(version))
    found = visualize.catalogue_scene("IMAGE")
    assert found.offset == offset and found.signed and set(found.files) == set(indices.BANDS)


def test_an_unknown_processing_version_or_address_is_refused(monkeypatch):
    for item in (catalogue_item(None), catalogue_item(host="example.com")):
        monkeypatch.setattr(cropper, "find_item", lambda *_, item=item: item)
        with pytest.raises((KeyError, ValueError)):
            visualize.catalogue_scene("IMAGE")


@pytest.mark.parametrize("offset, removed", [(0.0, True), (-0.1, False)])
def test_a_file_is_checked_before_its_offset_is_removed(tmp_path, offset, removed):
    # The darkest band is water at 0.005, so its file values are 50 without the offset and 1050 with it.
    link = make_bands(tmp_path, offset, {**PLANTS, "B02": 0.005})["B02"]
    assert visualize.offset_removed(link) is removed


def test_a_recorded_offset_is_only_ignored_if_the_file_proves_it_was_removed(monkeypatch):
    recorded = {"catalog": "earth-search", "scene_id": "S", "reflectance_offset": -0.1, "assets": {"B02": f"{FOLDER}/B02.tif"}}
    monkeypatch.setattr(radiometry, "read_overview", lambda _: np.array([0, 0, 150, 650]))
    assert visualize.analysis_scene(recorded).offset == 0
    visualize.offset_removed.cache_clear()
    monkeypatch.setattr(radiometry, "read_overview", lambda _: np.array([1230, 1700]))  # with the offset, or a bright desert without it
    with pytest.raises(radiometry.UnusableImage):
        visualize.analysis_scene(recorded)


def test_analyses_use_their_own_folder(monkeypatch):
    found = visualize.analysis_scene({"catalog": "earth-search", "scene_id": "S", "reflectance_offset": 0.0,
                                      "assets": {"B02": f"{FOLDER}/B02.tif"}})
    assert (found.offset, found.signed, found.files["B8A"]) == (0.0, False, f"{FOLDER}/B8A.tif")
    for link in (f"http://example.com/{FOLDER}/B02.tif", f"{FOLDER}/../../B02.tif", f"{FOLDER}/B02.tif?x=1", f"{FOLDER}/B03.tif"):
        with pytest.raises(ValueError):
            visualize.analysis_scene({"catalog": "earth-search", "scene_id": "S", "reflectance_offset": 0, "assets": {"B02": link}})
    with pytest.raises(KeyError):  # never guessed
        visualize.analysis_scene({"catalog": "earth-search", "scene_id": "S", "assets": {"B02": f"{FOLDER}/B02.tif"}})
    monkeypatch.setattr(cropper, "find_item", lambda *_: catalogue_item())
    assert visualize.analysis_scene({"catalog": "planetary-computer", "scene_id": "S"}).signed


# ---------------------------------------------------------------- the API

@pytest.fixture
def saved(monkeypatch, tmp_path):
    """A saved AOI with one Sentinel-2 and one Landsat image, and an analysis with only a target date."""
    area = {"geometry": SQUARE, "images": [{"satellite": "sentinel-2", "id": "S2"}, {"satellite": "landsat-8-9", "id": "L8"}]}
    job = {"aoi_geojson": SQUARE, "result": {"scenes": {"target": {"scene_id": "T"}, "baseline": None}}}
    monkeypatch.setattr(db, "get_area", lambda area_id: area if area_id == AREA_ID else None)
    monkeypatch.setattr(db, "get_job", lambda job_id: job if job_id == JOB_ID else None)
    made = scene(tmp_path)
    monkeypatch.setattr(visualize, "catalogue_scene", lambda _: made)
    monkeypatch.setattr(visualize, "analysis_scene", lambda _: made)
    return SimpleNamespace(area=area, job=job)


def test_the_list_has_everything_the_page_needs():
    reply = client.get("/api/visualize/indices").json()
    assert len(reply["indices"]) == 54 and reply["preview_columns"] == 8 and len(reply["version"]) == 12
    ndvi = next(index for index in reply["indices"] if index["id"] == "ndvi")
    assert (ndvi["low"], ndvi["high"], ndvi["bands"]) == (0, 0.9, ["B04", "B08"])
    assert ndvi["colours"] == indices.SCALES["green"]


@pytest.mark.parametrize("path", [f"areas/{AREA_ID}/S2", f"jobs/{JOB_ID}/target"])
def test_saved_aois_and_analyses_can_show_an_index_or_the_previews(saved, path):
    for name in ("ndvi", "previews"):
        reply = client.get(f"/api/visualize/{path}/{name}?v=1")
        assert reply.status_code == 200 and reply.headers["content-type"] == "image/png"
        assert "max-age" in reply.headers["cache-control"]


@pytest.mark.parametrize("path", [
    f"areas/{uuid.uuid4()}/S2/ndvi", f"areas/{AREA_ID}/OTHER/ndvi", f"areas/{AREA_ID}/L8/ndvi", f"areas/{AREA_ID}/S2/nope",
    f"jobs/{uuid.uuid4()}/target/ndvi", f"jobs/{JOB_ID}/baseline/ndvi"])
def test_anything_that_is_not_saved_is_not_found(saved, path):
    assert client.get(f"/api/visualize/{path}").status_code == 404


def test_unfinished_analyses_and_points_are_refused(saved):
    saved.job["result"] = None
    assert client.get(f"/api/visualize/jobs/{JOB_ID}/target/ndvi").status_code == 404
    saved.area["geometry"] = {"type": "Point", "coordinates": [86.4, 23.8]}
    reply = client.get(f"/api/visualize/areas/{AREA_ID}/S2/ndvi")
    assert reply.status_code == 422 and "can't be shown for this AOI" in reply.json()["detail"]


def test_problems_never_reveal_the_links_key(saved, monkeypatch, caplog):
    for problem, status in ((cropper.ImageNotFound(), 404), (cropper.NoData(), 422), (radiometry.UnusableImage(), 422), (RuntimeError("https://x/?sig=SECRET"), 502)):
        def fail(*_, problem=problem):
            raise problem
        monkeypatch.setattr(visualize, "read_band", fail)
        monkeypatch.setattr(visualize, "_cache", visualize.BandCache(0))
        reply = client.get(f"/api/visualize/areas/{AREA_ID}/S2/ndvi")
        assert reply.status_code == status
        assert "SECRET" not in reply.text + caplog.text
        assert "cache-control" not in reply.headers
    assert "RuntimeError" in caplog.text
