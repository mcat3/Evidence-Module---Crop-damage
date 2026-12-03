"""Explore for Agriculture (backend/api/explore.py) and assessments that read images chosen there.

The catalogue, the cropper and index drawing are stand-ins: nothing here reaches Microsoft's services.
"""
from __future__ import annotations

import io

import pytest
from PIL import Image

from backend.tests.conftest import square

PARCEL = square()
S2_BASE, S2_TARGET, S1_TARGET = "S2B_MSIL2A_20230715T052649_R105_T43QDV", "S2B_MSIL2A_20230915T052649_R105_T43QDV", "S1A_IW_GRDH_1SDV_20230913"
FILTERS = {"satellite": "sentinel-2", "start_date": "2023-07-01", "end_date": "2023-09-30", "max_cloud": 100,
           "frequency": "all", "frequency_days": None}


def _item(image_id: str, when: str, geometry: dict | None = None, **props) -> dict:
    lon, lat = PARCEL["coordinates"][0][0]
    footprint = geometry or {"type": "Polygon", "coordinates": [[[lon - 1, lat - 1], [lon + 1, lat - 1], [lon + 1, lat + 1],
                                                                 [lon - 1, lat + 1], [lon - 1, lat - 1]]]}
    return {"id": image_id, "geometry": footprint, "properties": {"datetime": f"{when}T05:26:49Z", "eo:cloud_cover": 3.2,
                                                                  "platform": "Sentinel-2B", **props}}


CATALOGUE = {
    "sentinel-2-l2a": [_item(S2_TARGET, "2023-09-15"), _item(S2_BASE, "2023-07-15")],
    "sentinel-1-rtc": [_item(S1_TARGET, "2023-09-13", **{"sar:polarizations": ["VV", "VH"]})],
}


def _png() -> bytes:
    out = io.BytesIO()
    Image.new("RGBA", (4, 4), (10, 120, 40, 255)).save(out, "PNG")
    return out.getvalue()


@pytest.fixture
def stand_ins(monkeypatch):
    from backend.api import explore

    calls = {"search": [], "crops": []}

    def fetch_items(**search):
        calls["search"].append(search)
        items = [i for c in search["collections"] for i in CATALOGUE.get(c, [])]
        if "ids" in search:
            items = [i for i in items if i["id"] in search["ids"]]
        return items

    def make_crop(req):
        calls["crops"].append((req.satellite, req.id))
        return _png(), "this machine"

    monkeypatch.setattr(explore.shared, "fetch_items", fetch_items)
    monkeypatch.setattr(explore.shared, "make_crop", make_crop)
    monkeypatch.setattr(explore, "draw_index", lambda satellite, image_id, index, geometry: _png())
    return calls


def save(client, **over):
    body = {"name": "North field", "geometry": PARCEL, **FILTERS,
            "images": [{"satellite": "sentinel-2", "id": S2_BASE}, {"satellite": "sentinel-2", "id": S2_TARGET},
                       {"satellite": "sentinel-1", "id": S1_TARGET}], **over}
    return client.post("/api/v1/explore/areas", json=body)


def test_only_the_satellites_the_assessment_reads_are_offered(client, stand_ins):
    assert [s["id"] for s in client.get("/api/v1/explore/satellites").json()] == ["sentinel-2", "sentinel-1"]
    r = client.post("/api/v1/explore/search", json={"geometry": PARCEL, **FILTERS, "satellite": "landsat-8-9"})
    assert r.status_code == 422


def test_search_lists_images_newest_first(client, stand_ins):
    r = client.post("/api/v1/explore/search", json={"geometry": PARCEL, **FILTERS})
    assert r.status_code == 200, r.text
    assert [i["id"] for i in r.json()["images"]] == [S2_TARGET, S2_BASE]


def test_saving_crops_every_image_and_matches_assessments_by_outline(client, stand_ins):
    r = save(client)
    assert r.status_code == 201, r.text
    area = r.json()
    assert sorted(stand_ins["crops"]) == sorted([("sentinel-2", S2_BASE), ("sentinel-2", S2_TARGET), ("sentinel-1", S1_TARGET)])
    assert area["geometry"]["type"] == "Polygon" and 3.5 < area["area_ha"] < 4.5
    # Saved again: everything is already cropped.
    assert client.post(f"/api/v1/explore/areas/{area['id']}", json={
        "name": "North field", "geometry": area["geometry"], **FILTERS,
        "images": [{"satellite": "sentinel-2", "id": S2_TARGET}]}).status_code == 200
    assert len(stand_ins["crops"]) == 3

    job = client.post("/api/v1/assess", json={"aoi": PARCEL, "baseline_date": "2023-07-15", "target_date": "2023-09-15",
                                              "crop_type": "soybean"}).json()
    listed = {j["job_id"]: j for j in client.get("/api/v1/jobs").json()}
    assert listed[job["job_id"]]["aoi_key"] == area["aoi_key"]

    # The page asks for each image's crop with the saved outline, and gets the one saving stored.
    images = client.post("/api/v1/explore/images", json={"images": area["images"], "geometry": area["geometry"]}).json()
    assert all(i["crop"] for i in images["images"])
    crop = client.get(f"/api/v1/explore/crops/{images['images'][0]['crop']}")
    assert crop.status_code == 200 and crop.headers["content-type"] == "image/png"


def test_a_parcel_must_be_a_polygon_the_assessment_accepts(client, stand_ins):
    assert save(client, geometry={"type": "Point", "coordinates": list(PARCEL["coordinates"][0][0])}).status_code == 422
    tiny = save(client, geometry=square(side_m=10))
    assert tiny.status_code == 422 and "0.05–500 ha" in tiny.json()["detail"]
    assert not stand_ins["crops"] and client.get("/api/v1/explore/areas").json() == []


def test_rename_and_delete(client, stand_ins):
    area = save(client).json()
    renamed = client.patch(f"/api/v1/explore/areas/{area['id']}", json={"name": "  South field "})
    assert renamed.status_code == 200 and renamed.json()["name"] == "South field"
    assert renamed.json()["images"] == area["images"]
    assert client.delete(f"/api/v1/explore/areas/{area['id']}").status_code == 204
    assert client.delete(f"/api/v1/explore/areas/{area['id']}").status_code == 404
    assert client.get("/api/v1/explore/areas").json() == []


def test_indices_are_drawn_only_for_a_parcels_own_images(client, stand_ins):
    listed = client.get("/api/v1/explore/indices").json()
    by_id = {(i["satellite"], i["id"]): i for i in listed["indices"]}
    assert by_id["sentinel-2", "bsi"]["feature"] == "bsi_target" and by_id["sentinel-2", "ndre"]["feature"] == "rendvi_target"
    assert by_id["sentinel-1", "vh"]["bands"] == ["VH"] and listed["version"]
    area = save(client).json()
    base = f"/api/v1/explore/areas/{area['id']}/images"
    ok = client.get(f"{base}/sentinel-2/{S2_TARGET}/ndvi")
    assert ok.status_code == 200 and ok.headers["content-type"] == "image/png"
    assert client.get(f"{base}/sentinel-1/{S1_TARGET}/vh-vv").status_code == 200
    assert client.get(f"{base}/sentinel-2/S2A_NOT_SAVED/ndvi").status_code == 404
    assert client.get(f"{base}/sentinel-2/{S2_TARGET}/vh").status_code == 404  # a radar index on an optical image


# ---------------------------------------------------------------- assessments with chosen images

CHOSEN = {"aoi": PARCEL, "baseline_date": "2023-07-15", "target_date": "2023-09-15", "crop_type": "soybean",
          "chosen_scenes": {"sentinel-2": {"baseline": S2_BASE, "target": S2_TARGET}, "sentinel-1": {"target": S1_TARGET}}}


def test_chosen_images_are_checked_against_the_catalogue(client, stand_ins):
    wrong_date = client.post("/api/v1/assess", json={**CHOSEN, "target_date": "2023-09-20"})
    assert wrong_date.status_code == 422
    assert "target date must be 2023-09-15" in wrong_date.json()["detail"]["message"]
    gone = client.post("/api/v1/assess", json={**CHOSEN, "chosen_scenes": {"sentinel-2": {"target": "S2A_GONE"}}})
    assert gone.status_code == 422 and "isn't in the catalogue" in gone.json()["detail"]["message"]
    far = square(lat=10.0, lon=70.0)
    elsewhere = client.post("/api/v1/assess", json={**CHOSEN, "aoi": far})
    assert elsewhere.status_code == 422 and "doesn't cover the parcel" in elsewhere.json()["detail"]["message"]
    extra = client.post("/api/v1/assess", json={**CHOSEN, "chosen_scenes": {"landsat": {"target": S2_TARGET}}})
    assert extra.status_code == 422


def test_chosen_images_reach_the_pipeline_and_are_part_of_the_request(client, stand_ins, monkeypatch):
    from backend.worker import tasks

    seen = []
    runner = tasks.PIPELINE_RUNNER
    monkeypatch.setattr(tasks, "PIPELINE_RUNNER", lambda job: seen.append(job["chosen_scenes"]) or runner(job))

    plain = client.post("/api/v1/assess", json={k: v for k, v in CHOSEN.items() if k != "chosen_scenes"}).json()
    chosen = client.post("/api/v1/assess", json=CHOSEN)
    assert chosen.status_code == 202, chosen.text  # not a duplicate of the run that picked its own images
    body = chosen.json()
    assert body["deduplication_status"] == "MISS" and body["request_fingerprint"] != plain["request_fingerprint"]
    assert seen == [None, CHOSEN["chosen_scenes"]]
    status = client.get(f"/api/v1/jobs/{body['job_id']}").json()
    assert status["chosen_scenes"] == CHOSEN["chosen_scenes"] and status["status"] == "COMPLETED"
    listed = {j["job_id"]: j for j in client.get("/api/v1/jobs").json()}
    assert listed[body["job_id"]]["chosen_scenes"] == CHOSEN["chosen_scenes"]
    assert "chosen_scenes" not in listed[plain["job_id"]]

    # The same images again are a duplicate, in any order of keys.
    again = client.post("/api/v1/assess", json={**CHOSEN, "chosen_scenes": {
        "sentinel-1": {"target": S1_TARGET}, "sentinel-2": {"target": S2_TARGET, "baseline": S2_BASE}}})
    assert again.status_code == 200 and again.json()["overlapping_job_id"] == body["job_id"]
    # Other images are not.
    other = client.post("/api/v1/assess", json={**CHOSEN, "chosen_scenes": {"sentinel-2": {"baseline": S2_BASE, "target": S2_TARGET}}})
    assert other.status_code == 202 and other.json()["job_id"] not in (body["job_id"], plain["job_id"])


def test_empty_choices_are_the_same_as_none(client, stand_ins):
    plain = client.post("/api/v1/assess", json={k: v for k, v in CHOSEN.items() if k != "chosen_scenes"}).json()
    empty = client.post("/api/v1/assess", json={**CHOSEN, "chosen_scenes": {"sentinel-2": {"baseline": None}}})
    assert empty.status_code == 200 and empty.json()["request_fingerprint"] == plain["request_fingerprint"]
