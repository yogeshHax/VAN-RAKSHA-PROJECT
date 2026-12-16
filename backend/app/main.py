"""
VAN-RAKSHA analysis service.

Responsibilities
----------------
* Vegetation index computation from real raster windows (rasterio + NumPy).
* TREE-EVIDENCE scoring that reproduces the versioned model file exactly.
* Evaluation arithmetic used by the research lab.
* Scene discovery, so the interface can report genuine satellite availability.

This service deliberately does nothing else: it does not detect unauthorised activity, does not
query permission records (none are public), and never fabricates observations.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from . import evidence, indices, sentinel

APP_VERSION = "0.1.0"
ROOT = Path(__file__).resolve().parents[2]
DB_PATH = ROOT / "data" / "van-raksha.db"

app = FastAPI(
    title="VAN-RAKSHA analysis service",
    version=APP_VERSION,
    description="Vegetation indices, TREE-EVIDENCE scoring and scene discovery for the Delhi monitoring region.",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:3000", "http://localhost:3000"],
    allow_methods=["*"],
    allow_headers=["*"],
)

try:
    import rasterio  # noqa: F401

    RASTERIO_VERSION = rasterio.__version__
    RASTERIO_AVAILABLE = True
except Exception as exc:  # pragma: no cover - environment dependent
    RASTERIO_VERSION = f"unavailable ({exc.__class__.__name__})"
    RASTERIO_AVAILABLE = False


@app.get("/api/health")
def health() -> dict:
    return {
        "service": "van-raksha-analysis",
        "version": APP_VERSION,
        "rasterio": RASTERIO_VERSION,
        "rasterio_available": RASTERIO_AVAILABLE,
        "model": evidence.load_model()["version"],
        "database": {
            "path": str(DB_PATH),
            "present": DB_PATH.exists(),
        },
        "capabilities": {
            "indices": RASTERIO_AVAILABLE,
            "evidence_scoring": True,
            "evaluation": True,
            "scene_search": True,
        },
    }


@app.get("/api/indices/definitions")
def definitions() -> dict:
    return {
        "indices": [
            {
                "name": name,
                "formula": indices.FORMULA[name],
                "interpretation": indices.INTERPRETATION[name],
            }
            for name in ("NDVI", "NDMI", "NBR")
        ],
        "limits": [
            "A reduction in NDVI does not prove that a tree was cut.",
            "NDMI indicates moisture conditions, not species or legal status.",
            "NBR supports burn assessment as one line of evidence.",
            "Index values are only meaningful with their acquisition date, sensor, resolution and quality metadata.",
        ],
    }


class SceneRef(BaseModel):
    red: str = Field(..., description="COG href for the red band (B04)")
    nir: str = Field(..., description="COG href for the near-infrared band (B08)")
    swir1: str = Field(..., description="COG href for SWIR1 (B11)")
    swir2: str = Field(..., description="COG href for SWIR2 (B12)")


class WindowRequest(BaseModel):
    scene: SceneRef
    bbox: list[float] = Field(..., min_length=4, max_length=4, description="[minx, miny, maxx, maxy] in WGS84")
    size: int = Field(320, ge=64, le=1024)
    preview: bool = True


@app.post("/api/indices/window")
def compute_window(req: WindowRequest) -> dict:
    """Compute NDVI/NDMI/NBR statistics for a real pixel window. Requires rasterio."""
    if not RASTERIO_AVAILABLE:
        raise HTTPException(
            status_code=503,
            detail="rasterio is not installed in this environment, so raster windows cannot be read. "
            "Install backend/requirements.txt in the analysis virtual environment.",
        )
    try:
        item = {
            "id": "direct-assets",
            "assets": {
                "B04": {"href": req.scene.red},
                "B08": {"href": req.scene.nir},
                "B11": {"href": req.scene.swir1},
                "B12": {"href": req.scene.swir2},
            },
        }
        arrays = sentinel.read_window(item, req.bbox, size=req.size)
        result = indices.compute_all(arrays["red"], arrays["nir"], arrays["swir1"], arrays["swir2"])
        response = {
            "bbox": req.bbox,
            "size": req.size,
            "valid_fraction": result["valid_fraction"],
            "stats": result["stats"],
            "note": "Computed from the supplied raster assets. Index values do not establish the cause of any change.",
        }
        if req.preview:
            response["ndvi_preview"] = indices.ndvi_png_base64(result["arrays"]["NDVI"])
        return response
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Raster read failed: {exc.__class__.__name__}: {exc}")


class ScoreRequest(BaseModel):
    delta_ndvi: Optional[float] = None
    persistence: Optional[float] = None
    corroboration: Optional[float] = None
    context: Optional[float] = None
    quality: Optional[float] = None
    observation_count: int = 0
    data_quality: str = "MODERATE"


@app.post("/api/evidence/score")
def score(req: ScoreRequest) -> dict:
    return evidence.score_case(
        delta_ndvi=req.delta_ndvi,
        persistence=req.persistence,
        corroboration=req.corroboration,
        context=req.context,
        quality=req.quality,
        observation_count=req.observation_count,
        data_quality=req.data_quality,
    )


class Sample(BaseModel):
    predicted: Optional[float]
    actual: str


class EvaluationRequest(BaseModel):
    samples: list[Sample]
    threshold: float = 0.5
    dataset_provenance: str = "UNKNOWN"


@app.post("/api/evaluation/metrics")
def metrics(req: EvaluationRequest) -> dict:
    result = evidence.evaluate_binary([s.model_dump() for s in req.samples], threshold=req.threshold)
    result["dataset_provenance"] = req.dataset_provenance
    if req.dataset_provenance == "DEMONSTRATION":
        result["warning"] = "Labels are demonstration fixtures; these metrics must not be reported as scientific results."
    return result


@app.get("/api/scenes/search")
def scenes(
    date_from: str,
    date_to: str,
    max_cloud: float = 20.0,
    limit: int = 5,
    bbox: str = "76.84,28.40,77.35,28.89",
) -> dict:
    """Discover real Sentinel-2 scenes over Delhi. Returns an honest empty list if none exist."""
    try:
        box = [float(x) for x in bbox.split(",")]
        items = sentinel.search_scenes(box, date_from, date_to, max_cloud=max_cloud, limit=limit)
        return {
            "catalogue": sentinel.STAC_URL,
            "bbox": box,
            "count": len(items),
            "scenes": [sentinel.scene_metadata(i) for i in items],
            "note": "Scene discovery only. No scene is ingested without an explicit pipeline run.",
        }
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"STAC search failed: {exc.__class__.__name__}: {exc}")


@app.get("/api/pipeline/last-run")
def last_run() -> dict:
    import sqlite3

    if not DB_PATH.exists():
        raise HTTPException(status_code=404, detail="Database not built. Run `npm run db:reset` first.")
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    rows = con.execute("SELECT * FROM ingest_runs ORDER BY started_at DESC LIMIT 5").fetchall()
    observations = con.execute(
        "SELECT source, COUNT(*) n, MIN(acquired_at) first, MAX(acquired_at) latest FROM observations GROUP BY source"
    ).fetchall()
    con.close()
    return {
        "runs": [dict(r) for r in rows],
        "observations": [dict(r) for r in observations],
        "satellite_data_ingested": len(observations) > 0,
    }
