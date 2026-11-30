"""Explore API tests (offline: the catalogue and database are replaced). Run as in test_pdf_report.py."""
import uuid
from urllib.parse import parse_qs, urlsplit

import pytest
from fastapi.testclient import TestClient

from backend.mining.app import db, explore
from backend.mining.app.main import app

client = TestClient(app)  # not used as a context manager, so start-up (database and storage) doesn't run

SQUARE = {"type": "Polygon", "coordinates": [[[82.5, 22.3], [82.6, 22.3], [82.6, 22.4], [82.5, 22.4], [82.5, 22.3]]]}
SEARCH = {"satellite": "sentinel-2", "start_date": "2025-11-30", "end_date": "2026-11-30", "geometry": SQUARE}


def item(item_id, when="2026-11-25T05:01:29Z", **props):
    return {"id": item_id, "geometry": SQUARE, "properties": {"datetime": when, **props}}


@pytest.fixture
def catalogue(monkeypatch):
    """Records each search. Set `calls.items` to choose what it returns."""
    class Calls(list):
        items: list = []

    calls = Calls()

    def fetch(**search):
        calls.append(search)
        return calls.items

    monkeypatch.setattr(explore, "fetch_items", fetch)
    return calls


def test_search_sends_the_area_dates_satellite_and_cloud_limit(catalogue):
    response = client.post("/api/explore/search", json={**SEARCH, "max_cloud": 20})
    assert response.status_code == 200 and response.json() == {"images": [], "truncated": False, "checked": 0}
    assert len(catalogue) == 1
    sent = catalogue[0]
    assert sent["collections"] == ["sentinel-2-l2a"]
    assert sent["intersects"] == SQUARE
    assert sent["datetime"] == "2025-11-30/2026-11-30"
    assert sent["query"] == {"eo:cloud_cover": {"lte": 20}}


def test_100_percent_cloud_and_radar_send_no_cloud_limit(catalogue):
    client.post("/api/explore/search", json=SEARCH)
    client.post("/api/explore/search", json={**SEARCH, "satellite": "sentinel-1", "max_cloud": 10})
    assert [call["query"] for call in catalogue] == [None, None]


def test_landsat_keeps_only_landsat_8_and_9_and_does_not_change_the_shared_settings(catalogue):
    platforms = {"platform": {"in": ["landsat-8", "landsat-9"]}}
    client.post("/api/explore/search", json={**SEARCH, "satellite": "landsat-8-9", "max_cloud": 5})
    assert catalogue[0]["query"] == {**platforms, "eo:cloud_cover": {"lte": 5}}
    assert explore.SATELLITES["landsat-8-9"]["query"] == platforms


def test_results_are_newest_first_and_say_when_there_are_more(catalogue):
    catalogue.items = [item("a", "2026-01-01T00:00:00Z"), item("b", "2026-03-01T00:00:00Z"), item("c")]
    body = client.post("/api/explore/search", json={**SEARCH, "limit": 2}).json()
    assert [image["id"] for image in body["images"]] == ["b", "a"]
    assert body["truncated"] is True
    assert catalogue[0]["max_items"] == 3


def search_by_frequency(frequency, days=None, **change):
    body = client.post("/api/explore/search", json={
        **SEARCH, "start_date": "2026-01-01", "frequency": frequency, "frequency_days": days, **change}).json()
    return [image["id"] for image in body["images"]], body


@pytest.mark.parametrize("frequency, days, kept", [
    ("all", None, ["feb3", "feb1", "jan31", "jan9", "jan8", "jan7", "jan1b", "jan1a"]),
    ("daily", None, ["feb3", "feb1", "jan31", "jan9", "jan8", "jan7", "jan1b"]),
    ("weekly", None, ["feb3", "jan9", "jan7"]),  # weeks from 1 Jan: 1-7, 8-14, then 29 Jan-4 Feb
    ("monthly", None, ["feb3", "jan9"]),
    ("custom", 8, ["feb3", "jan31", "jan9", "jan7"]),
    ("custom", 365, ["feb3"]),
])
def test_frequency_keeps_one_image_for_each_period(catalogue, frequency, days, kept):
    clouds = {"2026-01-01a": 50, "2026-01-01b": 40, "2026-01-07": 10, "2026-01-08": 30, "2026-01-09": 5,
              "2026-01-31": 20, "2026-02-01": 60, "2026-02-03": 1}
    names = {"2026-01-01a": "jan1a", "2026-01-01b": "jan1b", "2026-01-07": "jan7", "2026-01-08": "jan8",
             "2026-01-09": "jan9", "2026-01-31": "jan31", "2026-02-01": "feb1", "2026-02-03": "feb3"}
    catalogue.items = [item(names[key], f"{key[:10]}T0{5 + (key[10:] == 'b')}:00:00Z", **{"eo:cloud_cover": cloud})
                       for key, cloud in clouds.items()]
    ids, body = search_by_frequency(frequency, days)
    assert ids == kept
    assert body["checked"] == 8 and body["truncated"] is False
    assert catalogue[0]["max_items"] == (501 if frequency == "all" else explore.MAX_CHECKED + 1)


def test_frequency_weighs_how_much_of_the_area_is_covered_and_how_cloudy_it_is(catalogue):
    corner = {"type": "Polygon", "coordinates": [[[82.5, 22.3], [82.51, 22.3], [82.51, 22.31], [82.5, 22.31], [82.5, 22.3]]]}
    catalogue.items = [
        {**item("clear-corner", "2026-03-03T00:00:00Z", **{"eo:cloud_cover": 0}), "geometry": corner},
        item("cloudy", "2026-03-02T00:00:00Z", **{"eo:cloud_cover": 100}),
        item("half-clear", "2026-03-01T00:00:00Z", **{"eo:cloud_cover": 50}),
        {**item("no-footprint", "2026-03-04T00:00:00Z", **{"eo:cloud_cover": 0}), "geometry": None},
    ]
    assert search_by_frequency("monthly")[0] == ["half-clear"]


def test_frequency_keeps_the_newest_when_images_are_equal_including_radar_and_points(catalogue):
    catalogue.items = [item("older", "2026-03-01T00:00:00Z"), item("newer", "2026-03-05T00:00:00Z")]
    assert search_by_frequency("monthly", satellite="sentinel-1")[0] == ["newer"]
    assert search_by_frequency("monthly", geometry={"type": "Point", "coordinates": [82.55, 22.35]})[0] == ["newer"]


def test_images_that_begin_before_the_start_date_are_in_the_first_period(catalogue):
    catalogue.items = [
        {"id": name, "geometry": SQUARE, "properties": {"datetime": None, "start_datetime": f"{day}T00:00:00Z"}}
        for name, day in (("early", "2025-12-27"), ("first", "2026-01-02"))]
    for frequency in ("weekly", "monthly"):
        assert search_by_frequency(frequency, satellite="modis-sr")[0] == ["first"]


def test_a_cut_short_search_leaves_out_the_oldest_period(catalogue, monkeypatch):
    monkeypatch.setattr(explore, "MAX_CHECKED", 2)
    catalogue.items = [item("mar", "2026-03-01T00:00:00Z"), item("feb", "2026-02-01T00:00:00Z"), item("feb-unchecked", "2026-02-01T00:00:00Z")]
    ids, body = search_by_frequency("monthly")
    assert ids == ["mar"]
    assert body["truncated"] is True and body["checked"] == 2


def test_the_image_limit_applies_after_frequency(catalogue):
    catalogue.items = [item(str(day), f"2026-03-0{day}T00:00:00Z") for day in (3, 2, 1)]
    ids, body = search_by_frequency("daily", limit=2)
    assert ids == ["3", "2"]
    assert body["truncated"] is True


def test_days_are_ignored_unless_the_frequency_is_custom():
    assert explore.Filters(**{k: v for k, v in SEARCH.items() if k != "geometry"}, frequency="weekly", frequency_days=3).frequency_days is None


def test_summary_uses_the_catalogues_values_and_never_guesses():
    s2 = explore.image_summary("sentinel-2", item(
        "S2B_X", platform="Sentinel-2B", **{"eo:cloud_cover": 0.03, "s2:mean_solar_azimuth": 158.8, "s2:mean_solar_zenith": 45.6}))
    assert (s2["platform"], s2["cloud"], s2["sun_azimuth"]) == ("Sentinel-2B", 0.03, 158.8)
    assert s2["sun_elevation"] == pytest.approx(44.4)
    assert s2["off_nadir"] is None

    modis = explore.image_summary("modis-sr", {
        "id": "M", "geometry": None, "properties": {"datetime": None, "start_datetime": "2026-11-17T00:00:00Z"}})
    assert modis["date"] == "2026-11-17T00:00:00Z"
    assert modis["cloud"] is None and modis["sun_elevation"] is None

    assert explore.image_summary("sentinel-1", item("R", **{"eo:cloud_cover": 12}))["cloud"] is None


@pytest.mark.parametrize("satellite", explore.SATELLITES)
def test_every_satellite_has_preview_export_and_tile_links(satellite):
    summary = explore.image_summary(satellite, item("IMAGE.1_a-b"))
    for key in ("thumbnail", "export", "tiles"):
        query = parse_qs(urlsplit(summary[key]).query)
        assert query["collection"] == [explore.SATELLITES[satellite]["collection"]]
        assert query["item"] == ["IMAGE.1_a-b"]
        assert query["assets"]
    assert "{z}/{x}/{y}" in summary["tiles"]


def test_radar_images_use_the_bands_they_have():
    for polarizations, asset in ((["VV", "VH"], "vv"), (["VV"], "vv"), (["HH", "HV"], "hh"), (["HH"], "hh")):
        summary = explore.image_summary("sentinel-1", item("R", **{"sar:polarizations": polarizations}))
        assert parse_qs(urlsplit(summary["tiles"]).query)["assets"] == [asset]
        assert summary["bands"] == len(polarizations)
        assert "rescale=0%2C.4" in summary["tiles"]  # 0-0.2 turns land white


@pytest.mark.parametrize("platform, name", [
    ("Sentinel-2B", "Sentinel-2B"), ("sentinel-1d", "Sentinel-1D"), ("landsat-9", "Landsat 9"),
    ("aqua", "Aqua"), ("aqua,terra", "Aqua + Terra"), (None, None), ("", None),
])
def test_platform_names(platform, name):
    assert explore.platform_name(platform) == name


@pytest.mark.parametrize("change, message", [
    ({"geometry": {"type": "LineString", "coordinates": [[0, 0], [1, 1]]}}, "Polygon or Point"),
    ({"geometry": {"type": "Polygon", "coordinates": "nonsense"}}, "not valid"),
    ({"geometry": {"type": "Polygon", "coordinates": []}}, "WGS84"),
    ({"geometry": {"type": "Point", "coordinates": [660000, 2471000]}}, "WGS84"),
    ({"geometry": {"type": "Polygon", "coordinates": [[[0, 0], [1, 1], [1, 0], [0, 1], [0, 0]]]}}, "crosses over itself"),
    ({"start_date": "2026-12-01"}, "must not be after"),
    ({"satellite": "pixxel-firefly"}, "Input should be"),
    ({"max_cloud": 101}, "less than or equal to 100"),
    ({"frequency": "hourly"}, "Input should be"),
    ({"frequency": "custom"}, "needs a number of days"),
    ({"frequency": "custom", "frequency_days": 0}, "greater than or equal to 1"),
    ({"frequency": "custom", "frequency_days": 366}, "less than or equal to 365"),
    ({"frequency": "custom", "frequency_days": 2.5}, "valid integer"),
    ({"limit": 501}, "less than or equal to 500"),
])
def test_invalid_searches_are_rejected_before_reaching_the_catalogue(catalogue, change, message):
    response = client.post("/api/explore/search", json={**SEARCH, **change})
    assert response.status_code == 422
    assert message in response.text
    assert catalogue == []


def test_a_point_can_be_searched(catalogue):
    point = {"type": "Point", "coordinates": [82.5, 22.3]}
    assert client.post("/api/explore/search", json={**SEARCH, "geometry": point}).status_code == 200
    assert catalogue[0]["intersects"] == point


def test_catalogue_errors_are_reported_without_their_details(monkeypatch):
    def fail(**_):
        raise RuntimeError("internal address 10.0.0.1")

    monkeypatch.setattr(explore, "fetch_items", fail)
    response = client.post("/api/explore/search", json=SEARCH)
    assert response.status_code == 502
    assert response.json() == {"detail": "The satellite catalogue didn't respond. Try again in a moment."}


def test_saved_images_keep_their_order_and_missing_ones_are_listed(catalogue):
    catalogue.items = [item("b"), item("a")]
    refs = [{"satellite": "sentinel-2", "id": i} for i in ("a", "gone", "b")]
    body = client.post("/api/explore/images", json={"images": refs}).json()
    assert [image["id"] for image in body["images"]] == ["a", "b"]
    assert body["missing"] == ["gone"]


AREA = {**SEARCH, "name": "  North pit ", "max_cloud": 30, "images": [{"satellite": "sentinel-2", "id": "S2B_X"}]}


def test_areas_are_saved_and_updated(monkeypatch):
    calls = []
    monkeypatch.setattr(db, "save_area", lambda area_id, area: calls.append((area_id, area)) or {"id": "saved"})
    assert client.post("/api/explore/areas", json=AREA).status_code == 201
    area_id = uuid.uuid4()
    assert client.post(f"/api/explore/areas/{area_id}", json=AREA).status_code == 200
    assert [call[0] for call in calls] == [None, area_id]
    assert calls[0][1]["name"] == "North pit"
    assert calls[0][1]["images"] == AREA["images"]


def test_updating_an_unknown_area_is_a_404(monkeypatch):
    monkeypatch.setattr(db, "save_area", lambda *_: None)
    assert client.post(f"/api/explore/areas/{uuid.uuid4()}", json=AREA).status_code == 404


@pytest.mark.parametrize("change", [
    {"name": "   "}, {"images": []}, {"images": [{"satellite": "sentinel-2", "id": "a&item=b"}]},
])
def test_invalid_areas_are_not_saved(monkeypatch, change):
    monkeypatch.setattr(db, "save_area", lambda *_: pytest.fail("should not be saved"))
    assert client.post("/api/explore/areas", json={**AREA, **change}).status_code == 422
