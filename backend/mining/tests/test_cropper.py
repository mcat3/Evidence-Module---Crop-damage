"""Tests cropping on this machine, using small image files made here (offline). Run as in test_pdf_report.py."""
import io
import time
from concurrent.futures import ThreadPoolExecutor
from threading import Lock
from types import SimpleNamespace

import numpy as np
import pytest
import rasterio
from PIL import Image
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.warp import transform

from backend.mining.app import cropper, explore

# A 10 km square at 10 m per pixel, in the UTM zone that covers Dhanbad.
CRS, LEFT, TOP, SIZE = "EPSG:32645", 435000, 2635000, 1000


def make_file(path, pixels, overviews=()):
    with rasterio.open(path, "w", driver="GTiff", width=SIZE, height=SIZE, count=3, dtype="uint8", crs=CRS, nodata=0,
                       transform=from_origin(LEFT, TOP, 10, 10), tiled=True, blockxsize=256, blockysize=256) as out:
        out.write(pixels)
        if overviews:
            out.build_overviews(list(overviews), Resampling.nearest)
    return str(path)


def lonlat(x, y):
    """The longitude and latitude of a place in the file, where (0, 0) is the top left and (1, 1) the bottom right."""
    lon, lat = transform(CRS, "EPSG:4326", [LEFT + x * SIZE * 10], [TOP - y * SIZE * 10])
    return [lon[0], lat[0]]


def polygon(*rings):
    return {"type": "Polygon", "coordinates": [[lonlat(*point) for point in (*ring, ring[0])] for ring in rings]}


def crop(link, geometry):
    width, height = explore.crop_size("sentinel-2", geometry)
    png = cropper.crop_file(link, geometry, width, height)
    image = Image.open(io.BytesIO(png))
    assert (image.format, image.mode, image.size) == ("PNG", "RGBA", (width, height))
    return np.asarray(image)


def halves():
    """Red on the left and green on the right."""
    pixels = np.full((3, SIZE, SIZE), 1, "uint8")
    pixels[0, :, :SIZE // 2] = 200
    pixels[1, :, SIZE // 2:] = 200
    return pixels


def test_a_crop_shows_the_right_part_of_the_image_the_right_way_up(tmp_path):
    pixels = np.full((3, SIZE, SIZE), 50, "uint8")
    pixels[0, 300:400, 600:700] = 250  # one red block
    result = crop(make_file(tmp_path / "a.tif", pixels), polygon([(0.5, 0.2), (0.9, 0.2), (0.9, 0.6), (0.5, 0.6)]))
    rows, columns = np.nonzero(result[..., 0] == 250)
    height, width = result.shape[:2]
    assert columns.mean() / width == pytest.approx((0.65 - 0.5) / 0.4, abs=0.02)
    assert rows.mean() / height == pytest.approx((0.35 - 0.2) / 0.4, abs=0.02)


def test_everything_outside_the_outline_and_in_its_holes_is_transparent_and_blank(tmp_path):
    link = make_file(tmp_path / "a.tif", halves())
    triangle = crop(link, polygon([(0.2, 0.8), (0.8, 0.8), (0.5, 0.2)]))
    assert (triangle[..., 3] > 0).mean() == pytest.approx(0.5, abs=0.02)
    assert triangle[2, 2, 3] == 0 and triangle[-3, triangle.shape[1] // 2, 3] == 255
    assert set(np.unique(triangle[..., 3])) == {0, 255}
    assert not triangle[triangle[..., 3] == 0].any()  # no hidden colours are left outside

    ring = crop(link, polygon([(0.1, 0.1), (0.9, 0.1), (0.9, 0.9), (0.1, 0.9)], [(0.3, 0.3), (0.3, 0.7), (0.7, 0.7), (0.7, 0.3)]))
    height, width = ring.shape[:2]
    assert ring[height // 2, width // 2, 3] == 0
    assert ring[height // 2, width // 8, 3] == 255


def test_gaps_in_the_image_are_transparent_and_an_empty_area_is_reported(tmp_path):
    pixels = halves()
    pixels[:, :, :SIZE // 2] = 0
    link = make_file(tmp_path / "a.tif", pixels)
    half = crop(link, polygon([(0.3, 0.3), (0.7, 0.3), (0.7, 0.7), (0.3, 0.7)]))
    assert (half[..., 3] > 0).mean() == pytest.approx(0.5, abs=0.03)
    for empty in (polygon([(0.1, 0.1), (0.3, 0.1), (0.3, 0.3)]), polygon([(3, 3), (3.2, 3), (3.2, 3.2)])):
        with pytest.raises(cropper.NoData):
            crop(link, empty)


def test_a_dark_pixel_with_any_colour_is_not_a_gap(tmp_path):
    pixels = np.zeros((3, SIZE, SIZE), "uint8")
    pixels[2] = 1
    assert (crop(make_file(tmp_path / "a.tif", pixels), polygon([(0.2, 0.2), (0.6, 0.2), (0.6, 0.6), (0.2, 0.6)]))[..., 3] > 0).mean() > 0.95


def test_large_areas_read_a_smaller_copy_but_small_areas_use_full_detail(tmp_path):
    link = make_file(tmp_path / "a.tif", halves(), overviews=(2, 4, 8))
    with rasterio.open(link) as src:
        full = cropper.calculate_default_transform(src.crs, cropper.MAP_CRS, src.width, src.height, *src.bounds)[0].a
        levels = [cropper.best_overview(src, full * scale) for scale in (0.5, 1, 1.9, 2.1, 4.1, 7.9, 8.1, 100)]
    assert levels == [None, None, None, 0, 1, 1, 2, 2]
    with rasterio.open(make_file(tmp_path / "plain.tif", halves())) as src:
        assert cropper.best_overview(src, full * 100) is None

    area = polygon([(0.1, 0.1), (0.9, 0.1), (0.9, 0.9), (0.1, 0.9)])
    small = np.asarray(Image.open(io.BytesIO(cropper.crop_file(link, area, 90, 90))))
    red, green = small[45, 15], small[45, 75]
    assert red[0] == 200 and green[1] == 200  # still the right way round


@pytest.mark.parametrize("link", [
    "http://account.blob.core.windows.net/a.tif", "https://example.com/a.tif", "/etc/passwd",
    "https://blob.core.windows.net.example.com/a.tif", "https://example.com/?x=.blob.core.windows.net",
])
def test_only_microsofts_image_storage_is_opened(monkeypatch, link):
    catalogue(monkeypatch, [SimpleNamespace(assets={"visual": SimpleNamespace(href=link)})])
    with pytest.raises(ValueError):
        cropper.find_file("catalogue", "S2B_X")


def test_the_link_is_signed_and_a_missing_image_is_reported(monkeypatch):
    searches = catalogue(monkeypatch, [SimpleNamespace(assets={"visual": SimpleNamespace(href="https://a.blob.core.windows.net/x.tif")})])
    assert cropper.find_file("catalogue", "S2B_X") == "https://a.blob.core.windows.net/x.tif?signed"
    assert searches[0]["ids"] == ["S2B_X"] and searches[0]["collections"] == ["sentinel-2-l2a"]
    catalogue(monkeypatch, [])
    with pytest.raises(cropper.ImageNotFound):
        cropper.find_file("catalogue", "S2B_X")


def test_only_a_few_crops_run_at_once_and_a_failed_one_makes_room_for_the_next(monkeypatch):
    running, most, lock = 0, 0, Lock()

    def slow(*_):
        nonlocal running, most
        with lock:
            running += 1
            most = max(most, running)
        time.sleep(0.02)
        with lock:
            running -= 1
        raise OSError

    monkeypatch.setattr(cropper, "find_file", lambda *_: "link")
    monkeypatch.setattr(cropper, "crop_file", slow)

    def crop_one(_):
        with pytest.raises(OSError):
            cropper.crop_sentinel2("catalogue", "S2B_X", {}, 1, 1)

    with ThreadPoolExecutor(12) as pool:
        list(pool.map(crop_one, range(12)))
    assert most == cropper.AT_ONCE


def catalogue(monkeypatch, items):
    searches = []

    def search(**options):
        searches.append(options)
        return SimpleNamespace(items=lambda: iter(items))

    monkeypatch.setattr(cropper.Client, "open", lambda *_, **__: SimpleNamespace(search=search))
    monkeypatch.setattr(cropper.planetary_computer, "sign", lambda link: f"{link}?signed")
    return searches
