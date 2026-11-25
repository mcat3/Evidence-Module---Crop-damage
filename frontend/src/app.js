/* AgriProof single-page UI. Talks to the FastAPI service through the same-origin /api proxy.
 * All API data is inserted with textContent (via `el`), never innerHTML. */

const API = "/api/v1";
const $ = (s) => document.querySelector(s);

const GROUPS = {
  optical_sentinel2: "Optical · Sentinel-2 L2A",
  sar_sentinel1: "SAR · Sentinel-1 RTC",
  weather_soil_openmeteo: "Weather & soil · Open-Meteo ERA5",
};
const METRICS = [["mae_pct_points", "MAE (pp)"], ["rmse_pct_points", "RMSE (pp)"], ["nrmse_pct", "NRMSE (%)"],
                 ["r2", "R²"], ["mbe_pct_points", "MBE (pp)"], ["n_samples", "n"]];
// Same sequential single-hue ramp as the dossier (blue 100 -> 700).
const BINS = [[0, 5, "#cde2fb"], [5, 10, "#9ec5f4"], [10, 15, "#6da7ec"], [15, 20, "#3987e5"],
              [20, 25, "#2a78d6"], [25, 33, "#1c5cab"], [33, 50, "#184f95"], [50, 101, "#0d366b"]];

const state = { request: null, jobId: null, envelope: null, cases: null, polling: 0 };

// ------------------------------------------------------------------ helpers
function el(tag, props = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return n;
}
const isNM = (v) => v && typeof v === "object" && v.status === "NOT_MEASURED";
function fmt(v, d = 3) {
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v !== "number") return String(v);
  let s = v.toFixed(d);
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  return s === "-0" ? "0" : s;
}
function nmBadge(v) {
  return el("span", { class: "nm-wrap", title: v.detail || v.reason },
    el("span", { class: "badge nm" }, "⚠ NOT MEASURED"), el("code", { class: "reason" }, v.reason));
}
function mval(v, unit = "", d = 2) {
  if (isNM(v)) return nmBadge(v);
  const u = unit || v.unit || "";
  return el("span", {}, fmt(v.value, d), u ? el("span", { class: "unit" }, " " + u) : null);
}
async function api(path, opts = {}) {
  const res = await fetch(API + path, {
    headers: opts.body ? { "Content-Type": "application/json" } : {},
    ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let body = null;
  try { body = await res.json(); } catch { body = { error: `HTTP ${res.status}` }; }
  return { status: res.status, body };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (s, n = 12) => (s && s.length > n ? s.slice(0, n) + "…" : s);
function setStatus(msg, spinning = false) {
  const s = $("#status-line");
  s.hidden = !msg;
  s.replaceChildren(spinning ? el("span", { class: "spinner", "aria-hidden": "true" }) : "", msg || "");
}

// ------------------------------------------------------------------ map
const map = L.map("map", { zoomControl: true }).setView([18.975, 75.75], 13);
const esri = L.tileLayer(
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  { maxZoom: 19, attribution: "Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community" },
).addTo(map);
const osm = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  { maxZoom: 19, attribution: "© OpenStreetMap contributors" });
const damageLayer = L.featureGroup().addTo(map);
const aoiLayer = L.featureGroup().addTo(map);
const dupLayer = L.featureGroup().addTo(map);
L.control.layers({ "ESRI World Imagery": esri, "OpenStreetMap": osm },
  { "Parcel (AOI)": aoiLayer, "Pixel damage": damageLayer, "Duplicate-test AOI": dupLayer },
  { collapsed: true }).addTo(map);

map.pm.addControls({
  position: "topleft", drawMarker: false, drawCircleMarker: false, drawPolyline: false, drawCircle: false,
  drawText: false, cutPolygon: false, rotateMode: false, dragMode: false,
  drawPolygon: true, drawRectangle: true, editMode: true, removalMode: true,
});
map.pm.setGlobalOptions({ pathOptions: { color: "#ffffff", weight: 2, fillOpacity: 0.05 } });

const legend = L.control({ position: "bottomright" });
legend.onAdd = () => {
  const d = el("div", { class: "map-legend" }, el("strong", {}, "Pixel damage"), el("br"));
  for (const [lo, hi, c] of BINS) d.append(el("span", {}, el("i", { style: `background:${c}` }), `${lo}–${Math.min(hi, 100)}%`), el("br"));
  d.append(el("span", {}, el("i", { style: "background:transparent;outline:2px dashed #fab219" }), "NOT MEASURED"));
  return d;
};

map.on("pm:create", (e) => {
  aoiLayer.clearLayers();
  damageLayer.clearLayers();
  dupLayer.clearLayers();
  aoiLayer.addLayer(e.layer);
  const sync = () => setRequestAOI(e.layer.toGeoJSON().geometry, false);
  e.layer.on("pm:edit", sync);
  sync();
  state.jobId = null;
  $("#btn-dup").disabled = true;
});
map.on("pm:remove", (e) => {
  if (aoiLayer.hasLayer(e.layer)) aoiLayer.removeLayer(e.layer);
  if (aoiLayer.getLayers().length === 0) setRequestAOI(null, false);
});

function setRequestAOI(geometry, draw = true) {
  state.request = { ...(state.request || {}), aoi: geometry };
  $("#btn-assess").disabled = !geometry;
  const hint = $("#aoi-hint");
  hint.className = geometry ? "hint ok" : "hint";
  hint.textContent = geometry
    ? "Parcel ready. Set crop and dates, then run the assessment (duplicates are detected before any compute)."
    : "Draw a parcel with the polygon or rectangle tool (top-left of the map), or load a demo case.";
  if (draw && geometry) {
    aoiLayer.clearLayers();
    const layer = L.geoJSON(geometry, { style: { color: "#ffffff", weight: 2.5, fillOpacity: 0.04 } });
    layer.eachLayer((l) => aoiLayer.addLayer(l));
    map.fitBounds(aoiLayer.getBounds(), { padding: [60, 60], maxZoom: 17 });
  }
}

function utmDef(crs) {
  const code = Number(String(crs).split(":")[1]);
  const south = code > 32700;
  return `+proj=utm +zone=${code - (south ? 32700 : 32600)}${south ? " +south" : ""} +datum=WGS84 +units=m +no_defs`;
}
function drawDamage(pixels) {
  damageLayer.clearLayers();
  legend.remove();
  if (!pixels || pixels.status !== "MEASURED") return;
  const g = pixels.grid;
  const [a, b, c, d, e, f] = g.transform;
  const def = utmDef(g.crs);
  const ll = (col, row) => { const [lon, lat] = proj4(def, "WGS84", [a * col + b * row + c, d * col + e * row + f]); return [lat, lon]; };
  g.values_damage_pct.forEach((row, r) => row.forEach((v, cIdx) => {
    if (v === "OUTSIDE_AOI") return;
    const corners = [ll(cIdx, r), ll(cIdx + 1, r), ll(cIdx + 1, r + 1), ll(cIdx, r + 1)];
    const measured = typeof v === "number";
    const color = measured ? (BINS.find(([lo, hi]) => v >= lo && v < hi) || BINS[BINS.length - 1])[2] : null;
    L.polygon(corners, measured
      ? { stroke: false, fillColor: color, fillOpacity: 0.72, interactive: true }
      : { color: "#fab219", weight: 1, dashArray: "2 2", fillOpacity: 0, interactive: true })
      .bindTooltip(measured ? `${v.toFixed(1)}% damage` : `NOT MEASURED (${String(v).split(":")[1]})`,
        { sticky: true, className: "px-tip" })
      .addTo(damageLayer);
  }));
  legend.addTo(map);
  aoiLayer.bringToFront();
}

// ------------------------------------------------------------------ response card
function responseCard(res, context) {
  const b = res.body || {};
  const card = $("#response-card");
  if (res.status >= 400) {
    const detail = b.detail;
    const msg = Array.isArray(detail) ? detail.map((x) => `${(x.loc || []).slice(1).join(".")}: ${x.msg}`).join("; ")
      : (detail && (detail.message || detail.error)) || b.error || JSON.stringify(b);
    card.replaceChildren(el("div", { class: "resp err" },
      el("div", { class: "resp-head" }, el("span", { class: "http" }, String(res.status)),
        el("span", { class: "dedup" }, "REQUEST REJECTED"), el("span", { class: "label" }, context)),
      el("p", { class: "saved" }, msg)));
    return;
  }
  const hit = b.deduplication_status === "OVERLAP_HIT";
  const m = b.match || b.superseded_match;
  const matchedFp = b.evidence_package?.package?.job?.request_fingerprint;
  const rows = [
    ["deduplication_status", el("span", { class: "big" }, b.deduplication_status)],
    m && ["match_type", el("code", {}, m.match_type)],
    m && ["overlap_pct", el("span", { class: "big" }, `${fmt(m.overlap_pct_of_request, 2)} %`,
      el("span", { class: "unit" }, ` of this request · ${fmt(m.overlap_pct_of_existing, 2)} % of the matched parcel`))],
    m && ["date offsets", `baseline ${m.baseline_offset_days >= 0 ? "+" : ""}${m.baseline_offset_days} d · target ${m.target_offset_days >= 0 ? "+" : ""}${m.target_offset_days} d (tolerance ±5 d)`],
    ["request_fingerprint", el("code", {}, b.request_fingerprint)],
    hit && matchedFp && ["matched job fingerprint", el("code", {}, matchedFp,
      matchedFp === b.request_fingerprint ? "  (identical)" : "  (different request — spatial/temporal overlap)")],
    [hit ? "overlapping_job_id" : "job_id", el("code", {}, b.overlapping_job_id || b.job_id)],
    b.integrity && ["cached package integrity", b.integrity.verified
      ? el("span", { class: "badge ok" }, "✓ VERIFIED") : el("span", { class: "badge bad" }, "✗ FAILED")],
  ].filter(Boolean);
  const saved = hit
    ? (b.evidence_package
        ? "Redundant compute avoided: no Sentinel-2/Sentinel-1 scenes fetched, no Open-Meteo calls, no model run — the signed evidence package of the matching job was returned."
        : `Matching job is still ${b.evidence_status}; no second computation was started.`)
    : b.deduplication_status === "FORCED_RECOMPUTE"
      ? "force_recompute=true: deduplication bypassed, a new job supersedes the earlier match."
      : "No overlapping job (≥ 85 % area, ±5 days): a new job was queued for the live satellite + weather pipeline.";
  card.replaceChildren(el("div", { class: `resp ${hit ? "hit" : "miss"}` },
    el("div", { class: "resp-head" },
      el("span", { class: `badge ${hit ? "ok" : "info"}` }, `HTTP ${res.status}`),
      el("span", { class: "dedup" }, `${res.status} ${b.deduplication_status}`),
      el("span", { class: "label" }, context)),
    el("dl", {}, rows.map(([k, v]) => [el("dt", {}, k), el("dd", {}, v)])),
    el("p", { class: "saved" }, saved)));
}

// ------------------------------------------------------------------ evidence rendering
function renderEvidence(env) {
  const pkg = env.package, ev = pkg.evidence, job = pkg.job;
  state.envelope = env;
  state.jobId = job.job_id;
  state.request = { aoi: pkg.canonical_aoi, baseline_date: job.baseline_date, target_date: job.target_date, crop_type: job.crop_type };
  setRequestAOI(pkg.canonical_aoi, true);
  const f = $("#assess-form");
  f.crop_type.value = job.crop_type; f.baseline_date.value = job.baseline_date; f.target_date.value = job.target_date;
  $("#btn-dup").disabled = false;
  $("#btn-dup").title = "Re-submit this parcel to POST /api/v1/assess";
  history.replaceState(null, "", `?job=${job.job_id}`);

  $("#empty").hidden = true;
  $("#evidence").hidden = false;
  $("#verify-result").replaceChildren();
  $("#ev-title").textContent = ev.case?.title && !ev.case.title.startsWith("AgriProof") ? ev.case.title : "Crop-loss assessment";
  $("#ev-sub").replaceChildren(
    `Job `, el("code", {}, job.job_id), ` · ${job.crop_type} (declared) · ${job.baseline_date} → ${job.target_date} · `,
    `${fmt(job.aoi_area_ha, 2)} ha · source ${job.source}`);

  const p = ev.parcel_prediction;
  const feats = Object.fromEntries(ev.features.map((r) => [r.name, r]));
  const anomaly = feats.precip_anomaly_pct;
  const card = (k, v, s) => el("div", { class: "card" }, el("div", { class: "k" }, k), el("div", { class: "v" }, v), el("div", { class: "s" }, s));
  const spread = p.tree_ensemble_spread_pct;
  $("#cards").replaceChildren(
    card("Parcel crop damage", mval(p.damage_pct, "%", 1), spread ? `tree spread ${fmt(spread.p10, 1)}–${fmt(spread.p90, 1)} %` : "prediction withheld"),
    card("Estimated yield loss", mval(p.estimated_yield_loss_t_ha, "t/ha", 3), `ref. yield ${fmt(p.reference_yield_t_ha)} t/ha (indicative)`),
    card("≥ 33 % loss threshold", isNM(p.meets_33pct_loss_threshold) ? nmBadge(p.meets_33pct_loss_threshold) : fmt(p.meets_33pct_loss_threshold), "SDRF/NDRF input subsidy"),
    card("Rainfall vs 10-yr normal", anomaly.status === "MEASURED" ? el("span", {}, `${anomaly.value > 0 ? "+" : ""}${fmt(anomaly.value, 2)}`, el("span", { class: "unit" }, " %")) : nmBadge(anomaly),
      anomaly.status === "MEASURED" ? `${fmt(feats.precip_cum_mm.value, 0)} mm in window` : ""),
    card("Feature coverage", el("span", {}, String(ev.missingness.measured), el("span", { class: "unit" }, " / 17")),
      `${ev.missingness.not_measured} NOT MEASURED`),
    card("Parcel ground-truth error", isNM(ev.parcel_ground_truth_metrics) ? el("span", { class: "badge nm" }, "⚠ NOT MEASURED")
      : el("span", {}, fmt(ev.parcel_ground_truth_metrics.absolute_error_pct_points, 2), el("span", { class: "unit" }, " pp")),
      isNM(ev.parcel_ground_truth_metrics) ? ev.parcel_ground_truth_metrics.reason : "vs supplied harvest loss"),
  );

  // 17-feature table grouped 7 / 4 / 6
  const table = $("#features");
  table.replaceChildren(el("thead", {}, el("tr", {}, el("th", { class: "num" }, "#"), el("th", {}, "Feature"),
    el("th", { class: "num" }, "Value"), el("th", {}, "Status"))));
  for (const [g, label] of Object.entries(GROUPS)) {
    const rows = ev.features.filter((r) => r.group === g);
    const nm = rows.filter((r) => r.status === "NOT_MEASURED").length;
    const tb = el("tbody", {}, el("tr", { class: "group" }, el("th", { colspan: "4" }, `${label} (${rows.length})`,
      el("span", { class: "unit" }, nm ? `${rows.length - nm}/${rows.length} measured · ${nm} NOT MEASURED` : "all measured"))));
    for (const r of rows) {
      const measured = r.status === "MEASURED";
      tb.append(el("tr", { class: measured ? "" : "nm-row" },
        el("td", { class: "num" }, String(r.index)),
        el("td", {}, el("code", {}, r.name)),
        el("td", { class: "num" }, measured ? [fmt(r.value, 4), el("span", { class: "unit" }, " " + r.unit)] : "—"),
        el("td", {}, measured ? el("span", { class: "unit" }, "measured") : [nmBadge(r), el("span", { class: "detail" }, r.detail || "")])));
    }
    table.append(tb);
  }

  // metrics + disclosure
  const h = ev.calibration_holdout_metrics;
  $("#sim-notice").replaceChildren(
    el("strong", {}, "⚠ Calibration simulation notice — these metrics are NOT real-world field accuracy."),
    el("p", {}, `Label provenance: ${h.label_provenance}. `, ...(h.limitations || []).map((l) => l + " ")));
  const mrow = (name, sub, m) => el("tr", {}, el("td", {}, el("strong", {}, name), sub ? el("span", { class: "detail" }, sub) : null),
    METRICS.map(([k]) => el("td", { class: "num" }, m[k] === undefined ? "—" : fmt(m[k], 3))));
  $("#metrics").replaceChildren(
    el("thead", {}, el("tr", {}, el("th", {}, "Held-out evaluation"), METRICS.map(([, l]) => el("th", { class: "num" }, l)))),
    el("tbody", {},
      mrow("All 17 features measured", null, h.complete_feature_metrics),
      mrow("This request's missingness pattern",
        h.request_pattern_metrics.imputed_features.length ? `imputed: ${h.request_pattern_metrics.imputed_features.join(", ")}` : "no imputation",
        h.request_pattern_metrics)));
  $("#split-note").textContent = `${h.split.method}. Held-out districts: ${h.split.test_locations.join(", ")}. `
    + `NRMSE = ${h.definitions.nrmse}. MBE = ${h.definitions.mbe}.`;
  const gt = ev.parcel_ground_truth_metrics;
  $("#gt-block").replaceChildren(isNM(gt)
    ? el("div", { class: "notice" }, nmBadge(gt), el("p", {}, gt.detail || ""))
    : el("table", {}, el("tbody", {},
        [["Ground-truth loss (supplied)", `${fmt(gt.ground_truth_loss_pct)} %`], ["Predicted loss", `${fmt(gt.predicted_loss_pct)} %`],
         ["Absolute error", `${fmt(gt.absolute_error_pct_points)} pp`]].map(([k, v]) => el("tr", {}, el("th", {}, k), el("td", { class: "num" }, v))),
        el("tr", { class: "nm-row" }, el("th", {}, "RMSE / R² / NRMSE"), el("td", {}, nmBadge(gt.rmse_r2_nrmse))))));
  $("#disclosures").replaceChildren(...ev.disclosures.map((d) => el("li", {}, d)));

  $("#dossier").src = `${API}/evidence/${job.job_id}/html`;
  drawDamage(ev.pixel_level_damage);
  refreshHistory();
}

// ------------------------------------------------------------------ flows
async function followJob(jobId) {
  const token = ++state.polling;
  const t0 = Date.now();
  for (;;) {
    const { status, body } = await api(`/evidence/${jobId}/json`);
    if (token !== state.polling) return;                       // superseded by another action
    if (status === 200) { setStatus(""); renderEvidence(body); return; }
    if (status !== 202) {
      setStatus(`Job ${short(jobId, 8)} ${body.error || "failed"}: ${body.job?.error || ""}`);
      refreshHistory();
      return;
    }
    const secs = Math.round((Date.now() - t0) / 1000);
    setStatus(`Job ${short(jobId, 8)} ${body.status} · ${secs}s — fetching Sentinel-2, Sentinel-1, WorldCover and Open-Meteo, then running the model…`, true);
    await sleep(3000);
  }
}

async function submitAssess(request, context) {
  setStatus("Submitting — SHA-256 fingerprint + PostGIS overlap check…", true);
  const res = await api("/assess", { method: "POST", body: request });
  responseCard(res, context);
  if (res.status === 200 && res.body.evidence_package) {
    setStatus("");
    renderEvidence({ ...res.body.evidence_package, verification: res.body.integrity });
  } else if (res.status === 200 || res.status === 202) {
    await followJob(res.body.job_id);
  } else {
    setStatus("");
  }
  return res;
}

async function loadCase(caseId, label) {
  if (!state.cases) state.cases = (await api("/demo/cases")).body;
  const c = state.cases.find((x) => x.case_id === caseId);
  if (!c) { setStatus(`Demo case ${caseId} not found`); return; }
  dupLayer.clearLayers();
  setRequestAOI(c.request.aoi.geometry || c.request.aoi, true);
  await submitAssess(c.request, label);
}

function shiftEast(geometry, metres) {
  const shiftRing = (ring) => ring.map(([lon, lat]) => [lon + metres / (111320 * Math.cos((lat * Math.PI) / 180)), lat]);
  const coords = geometry.type === "Polygon" ? geometry.coordinates.map(shiftRing)
    : geometry.coordinates.map((poly) => poly.map(shiftRing));
  return { type: geometry.type, coordinates: coords };
}

async function testDuplicate() {
  if (!state.request?.aoi || !state.jobId) return;
  const mode = $("#dup-mode").value;
  const aoi = mode === "shift15" ? shiftEast(state.request.aoi, 15) : state.request.aoi;
  dupLayer.clearLayers();
  L.geoJSON(aoi, { style: { color: "#00e5ff", weight: 2, dashArray: "6 5", fillOpacity: 0 } }).eachLayer((l) => dupLayer.addLayer(l));
  const req = { aoi, baseline_date: state.request.baseline_date, target_date: state.request.target_date, crop_type: state.request.crop_type };
  setStatus("Re-submitting to POST /api/v1/assess…", true);
  const res = await api("/assess", { method: "POST", body: req });
  responseCard(res, mode === "shift15" ? "Duplicate test · AOI shifted 15 m east (cyan dashed)" : "Duplicate test · exact resubmission");
  $("#results").scrollTo({ top: 0, behavior: "smooth" });
  setStatus("");
  if (res.status === 202) await followJob(res.body.job_id);       // a genuine MISS (e.g. very small parcel)
  else refreshHistory();
}

async function verifyIntegrity() {
  const out = $("#verify-result");
  out.replaceChildren(el("div", { class: "verify" }, "Re-verifying stored package…"));
  const { status, body } = await api(`/evidence/${state.jobId}/verify`);
  if (!body.checks) { out.replaceChildren(el("div", { class: "verify bad" }, `HTTP ${status}: ${body.error || body.status}`)); return; }
  out.replaceChildren(el("div", { class: `verify ${body.verified ? "ok" : "bad"}` },
    body.verified ? el("span", { class: "badge ok" }, "✓ VERIFIED") : el("span", { class: "badge bad" }, "✗ VERIFICATION FAILED"),
    ` HTTP ${status} · checked ${body.checked_at}`,
    el("ul", {}, Object.entries(body.checks).map(([k, v]) => el("li", {}, v ? "✓ " : "✗ ", el("code", {}, k)))),
    el("span", { class: "detail" }, "recomputed SHA-256 ", el("code", {}, body.recomputed_sha256)),
    el("span", { class: "detail" }, "database SHA-256 ", el("code", {}, body.database_sha256))));
}

function downloadJson() {
  const blob = new Blob([JSON.stringify(state.envelope, null, 2)], { type: "application/json" });
  const a = el("a", { href: URL.createObjectURL(blob), download: `agriproof-evidence-${state.jobId}.json` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function refreshHistory() {
  const { status, body } = await api("/jobs?limit=25");
  if (status !== 200) return;
  const chip = (s) => el("span", { class: `badge ${s === "COMPLETED" ? "ok" : s === "FAILED" ? "bad" : "info"}` }, s);
  $("#history-list").replaceChildren(...body.map((j) => el("li", {}, el("button", {
    type: "button", class: j.job_id === state.jobId ? "active" : "",
    onclick: () => { dupLayer.clearLayers(); $("#response-card").replaceChildren(); followJob(j.job_id); },
  }, chip(j.status),
     el("span", {}, `${j.crop_type} · ${fmt(j.lat, 4)}, ${fmt(j.lon, 4)} · ${fmt(j.aoi_area_ha, 1)} ha`,
       el("span", { class: "meta" }, ` · ${j.baseline_date} → ${j.target_date}`)),
     el("span", { class: "meta" }, `${j.source} · ${short(j.job_id, 8)}`)))));
}

async function refreshHealth() {
  try {
    const r = await fetch("/health");
    const b = await r.json();
    const pill = $("#health");
    pill.className = `pill ${b.status === "UP" ? "up" : "down"}`;
    pill.textContent = `API ${b.status}`;
    pill.title = Object.entries(b.dependencies).map(([k, v]) => `${k}: ${v.status}`).join(" · ");
  } catch { $("#health").className = "pill down"; $("#health").textContent = "API DOWN"; }
}

// ------------------------------------------------------------------ wiring
$("#btn-demo").addEventListener("click", () => loadCase("beed_soybean_2023", "Demo · Beed Kharif soybean 2023 (cropland)"));
$("#btn-town").addEventListener("click", () => loadCase("beed_town_negative_control", "Negative control · Beed town centre (built-up)"));
$("#btn-dup").addEventListener("click", testDuplicate);
$("#btn-verify").addEventListener("click", verifyIntegrity);
$("#btn-open").addEventListener("click", () => window.open(`${API}/evidence/${state.jobId}/html`, "_blank", "noopener"));
$("#btn-print").addEventListener("click", () => {
  const frame = $("#dossier");
  try { frame.contentWindow.focus(); frame.contentWindow.print(); }
  catch { window.open(`${API}/evidence/${state.jobId}/html`, "_blank"); }
});
$("#btn-json").addEventListener("click", () => {
  $("#json-pre").textContent = JSON.stringify(state.envelope, null, 2);
  $("#json-dialog").showModal();
});
$("#btn-download").addEventListener("click", downloadJson);
$("#dlg-download").addEventListener("click", downloadJson);
$("#dlg-close").addEventListener("click", () => $("#json-dialog").close());
$("#btn-refresh").addEventListener("click", refreshHistory);
$("#assess-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.target;
  if (!state.request?.aoi) return;
  dupLayer.clearLayers();
  submitAssess({
    aoi: state.request.aoi, crop_type: f.crop_type.value, baseline_date: f.baseline_date.value,
    target_date: f.target_date.value, force_recompute: f.force_recompute.checked,
  }, "Assessment request");
});

refreshHealth();
refreshHistory();
setInterval(refreshHealth, 30000);
// Shareable entry points: ?demo=beed|town (optionally &dup=1 to run the duplicate test), ?job=<id>
const params = new URLSearchParams(location.search);
(async () => {
  const demo = { beed: ["beed_soybean_2023", "Demo · Beed Kharif soybean 2023 (cropland)"],
                 town: ["beed_town_negative_control", "Negative control · Beed town centre (built-up)"] }[params.get("demo")];
  if (demo) {
    await loadCase(...demo);
    if (params.get("dup") === "1") await testDuplicate();
  } else if (params.get("job")) {
    await followJob(params.get("job"));
  }
})();
