#!/usr/bin/env python3
"""Build the curved New Cabell bluestone single-fetch residual atlas.

Poly Haven large_grey_tiles is a CC0 outdoor large-format mineral-tile donor.
The runtime owns New Cabell's curved lattice, seams, unit tone, lighting, and
terrain conformance. This pipeline therefore extracts only joint-free interior
rectangles and converts them into two data residuals in one RGBA texture:

* RGB: final multiplicative albedo modulation residual, encoded around 0.5 as
  linear data (not color), with broad stains, luminance response, and chroma
  already attenuated offline so the fragment shader does not need sRGB decode,
  luminance reconstruction, or per-channel color-management math.
* A: one scalar microrelief/occlusion/roughness residual, encoded around 0.5.
  Positive values are raised/rough mineral residual; negative values are
  occluded cleft/pore residual. There is deliberately no tangent-normal donor
  payload, no second logical texture half, and no second runtime fetch.

Donor joints, dirt, moss, lattice, chips, and edge arrises are excluded. Donor
images are cached only under the ignored .artifacts directory and are never
committed.
"""
from __future__ import annotations

import hashlib
import json
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
CACHE_DIR = ROOT / ".artifacts/texture-source-cache/large_grey_tiles"
REVIEW_DIR = ROOT / ".artifacts/curved-bluestone-review"
OUT = ROOT / "public/assets/textures/paving/curved-bluestone"
BASE_URL = "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/2k/large_grey_tiles"
SOURCE_PAGE = "https://polyhaven.com/a/large_grey_tiles"

SOURCES = {
    "diffuse": ("large_grey_tiles_diff_2k.jpg", "f292051b23077e1a55f758076f2ad599", 1864784),
    "roughness": ("large_grey_tiles_rough_2k.jpg", "560d74cc41153298a3cbcf9da242a13a", 1596490),
    "ao": ("large_grey_tiles_ao_2k.jpg", "baf8e02dc2a22af5803b58a488237994", 1515083),
}

# The tangent-normal donor input was audited in R1WALKMAT1 but is intentionally
# not downloaded or packed here: the cost-redesigned runtime has no donor normal
# branch. This exact provenance note records that rejection decision.
REJECTED_DONOR_PAYLOADS = {
    "normal_gl": {
        "url": f"{BASE_URL}/large_grey_tiles_nor_gl_2k.jpg",
        "md5": "0f92d894ef1890cb7c55aadb1d6064f6",
        "bytes": 2056176,
        "reason": "tangent-normal lighting requires a second packed half/fetch or extra channels plus derivative frame reconstruction; alpha scalar microrelief is the bounded replacement",
    }
}

# Sixteen distinct donor-interior rectangles in source 2k pixels. The visual
# audit contact sheet was downscaled for review, while these logged coordinates
# remain exact source-image coordinates; rejected crops had black leaf
# inclusions, mossy vertical donor joints, dominant white vein/stain blobs, or
# out-of-frame candidates. These rectangles stay inside donor tiles with margin
# from every donor joint/arris; they intentionally overlap neither donor joints
# nor one another. No mirrored derivatives are used.
CROP_SPECS = [
    {"origin": [240, 90], "auditCandidate": [240, 90]},
    {"origin": [420, 460], "auditCandidate": [420, 460]},
    {"origin": [490, 140], "auditCandidate": [490, 140]},
    {"origin": [620, 500], "auditCandidate": [620, 500]},
    {"origin": [1040, 470], "auditCandidate": [1040, 470]},
    {"origin": [1220, 120], "auditCandidate": [1220, 120]},
    {"origin": [1540, 120], "auditCandidate": [1540, 120]},
    {"origin": [1660, 470], "auditCandidate": [1660, 470]},
    {"origin": [1820, 160], "auditCandidate": [1820, 160]},
    {"origin": [230, 800], "auditCandidate": [230, 800]},
    {"origin": [300, 1140], "auditCandidate": [300, 1140]},
    {"origin": [500, 800], "auditCandidate": [500, 800]},
    {"origin": [570, 1130], "auditCandidate": [570, 1130]},
    {"origin": [1660, 1120], "auditCandidate": [1660, 1120]},
    {"origin": [760, 1480], "auditCandidate": [760, 1480]},
    {"origin": [1360, 1480], "auditCandidate": [1360, 1480]},
]

REJECTED_AUDIT_CANDIDATES = [
    {"origin": [960, 110], "reason": "black leaf/organic inclusion inside crop"},
    {"origin": [1280, 500], "reason": "continuous mossy vertical donor joint inside crop"},
    {"origin": [910, 1180], "reason": "dominant donor stain/organic spall blob inside crop"},
    {"origin": [1240, 780], "reason": "dominant branching white donor vein inside crop"},
    {"origin": [1900, 1120], "reason": "crop crosses donor texture boundary"},
]

CROP_W = 200
CROP_H = 100
CELL_W = 128
CELL_H = 64
COLS = 4
ATLAS_W = 512
ATLAS_H = 256
DONOR_TEXTURE_METERS = 9.0
CROP_PHYSICAL_METERS = [CROP_W / 2048 * DONOR_TEXTURE_METERS, CROP_H / 2048 * DONOR_TEXTURE_METERS]
RUNTIME_CELL_METERS = [1.27, 0.61]
SCALE_CORRECTION_PERCENT = {
    "chainageX": RUNTIME_CELL_METERS[0] / CROP_PHYSICAL_METERS[0] * 100.0,
    "lateralY": RUNTIME_CELL_METERS[1] / CROP_PHYSICAL_METERS[1] * 100.0,
}
TARGET_LINEAR_MEAN = np.array([0.6866853124, 0.6444796820, 0.5711248295], dtype=np.float32)
LUMA_WEIGHTS = np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
TARGET_LUMA = float(np.dot(TARGET_LINEAR_MEAN, LUMA_WEIGHTS))

# Data encodings are linear byte data, not displayed colors. RGB residuals use
# a wider scale because the final modulation is intentionally shallow; alpha
# uses a slightly narrower scale because occlusion/roughness residuals have
# stronger local amplitude. The shader decode is one multiply per channel.
MODULATION_ENCODE_SCALE = 3.2
SCALAR_ENCODE_SCALE = 2.4


def srgb_to_linear(arr: np.ndarray) -> np.ndarray:
    return np.where(arr <= 0.04045, arr / 12.92, ((arr + 0.055) / 1.055) ** 2.4).astype(np.float32)


def fetch(name: str, expected_md5: str, expected_bytes: int) -> Path:
    path = CACHE_DIR / name
    if not path.exists():
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        request = urllib.request.Request(f"{BASE_URL}/{name}", headers={"User-Agent": "uva-simulator-texture-pipeline/1.0"})
        with urllib.request.urlopen(request, timeout=60) as response:
            path.write_bytes(response.read())
    data = path.read_bytes()
    md5 = hashlib.md5(data).hexdigest()
    if len(data) != expected_bytes or md5 != expected_md5:
        raise SystemExit(f"{name} exact input mismatch: bytes {len(data)}/{expected_bytes}, md5 {md5}/{expected_md5}")
    return path


def open_source(key: str, mode: str) -> Image.Image:
    filename, md5, byte_count = SOURCES[key]
    return Image.open(fetch(filename, md5, byte_count)).convert(mode)


def crop_cells(image: Image.Image) -> list[Image.Image]:
    cells: list[Image.Image] = []
    for spec in CROP_SPECS:
        x, y = spec["origin"]
        cell = image.crop((x, y, x + CROP_W, y + CROP_H))
        cells.append(cell.resize((CELL_W, CELL_H), Image.Resampling.LANCZOS))
    return cells


def gaussian_blur_channel(channel: np.ndarray, sigma: float) -> np.ndarray:
    radius = int(np.ceil(sigma * 3.0))
    offsets = np.arange(-radius, radius + 1, dtype=np.float32)
    kernel = np.exp(-(offsets ** 2) / (2.0 * sigma * sigma))
    kernel /= kernel.sum()
    padded = np.pad(channel.astype(np.float32), radius, mode="edge")
    horizontal = np.array([np.convolve(row, kernel, mode="same") for row in padded], dtype=np.float32)
    blurred = np.array([np.convolve(horizontal[:, column], kernel, mode="same") for column in range(horizontal.shape[1])], dtype=np.float32).T
    return blurred[radius:-radius, radius:-radius]


def grade_albedo_cells(cells: list[Image.Image]) -> tuple[list[Image.Image], list[np.ndarray], list[dict[str, object]]]:
    """Return neutral-encoded RGB residual cells plus final linear residuals."""
    encoded_cells: list[Image.Image] = []
    residual_cells: list[np.ndarray] = []
    stats: list[dict[str, object]] = []
    for cell in cells:
        arr = srgb_to_linear(np.asarray(cell.convert("RGB"), dtype=np.float32) / 255.0)
        mean = arr.reshape(-1, 3).mean(axis=0)
        scale = np.clip(TARGET_LINEAR_MEAN / np.maximum(mean, 0.01), 0.62, 1.9)
        arr *= scale.reshape(1, 1, 3)

        # Split broad weathering, meso mineral relief, and pixel-scale noise.
        # This is the visually successful R1WALKMAT1 donor grading, retained
        # because it is offline and therefore free in the frame-cost budget.
        broad_pass = np.empty_like(arr)
        meso_pass = np.empty_like(arr)
        for channel in range(3):
            broad_source = gaussian_blur_channel(arr[:, :, channel], 4.0)
            meso_source = gaussian_blur_channel(arr[:, :, channel], 0.9)
            broad_pass[:, :, channel] = broad_source - TARGET_LINEAR_MEAN[channel]
            meso_pass[:, :, channel] = meso_source - broad_source
        micro_residual = arr - np.stack([gaussian_blur_channel(arr[:, :, channel], 0.9) for channel in range(3)], axis=2)
        arr = TARGET_LINEAR_MEAN.reshape(1, 1, 3) + broad_pass * 0.32 + meso_pass * 1.18 + micro_residual * 0.20
        arr = np.where(arr > 0.62, 0.62 + (arr - 0.62) * 0.42, arr)
        luma = arr @ LUMA_WEIGHTS
        ratio = luma / max(TARGET_LUMA, 0.0001)
        arr *= (np.clip(ratio, 0.88, 1.12) / np.maximum(ratio, 0.0001))[:, :, None]
        mean2 = arr.reshape(-1, 3).mean(axis=0)
        arr *= (TARGET_LINEAR_MEAN / np.maximum(mean2, 0.01)).reshape(1, 1, 3)
        luma2 = arr @ LUMA_WEIGHTS
        ratio2 = luma2 / max(TARGET_LUMA, 0.0001)
        arr *= (np.clip(ratio2, 0.88, 1.12) / np.maximum(ratio2, 0.0001))[:, :, None]

        # Bake the exact R1WALKMAT1 runtime response shape offline: luminance
        # residual attenuated to 64%, then only 16% chroma mixed back in. The
        # shader consequently treats RGB as the final modulation residual.
        channel_residual = arr / TARGET_LINEAR_MEAN.reshape(1, 1, 3) - 1.0
        final_luma_ratio = (arr @ LUMA_WEIGHTS) / TARGET_LUMA
        luma_residual = final_luma_ratio - 1.0
        modulation_residual = luma_residual[:, :, None] * (0.64 * 0.84) + channel_residual * 0.16
        modulation_residual -= modulation_residual.reshape(-1, 3).mean(axis=0).reshape(1, 1, 3)
        modulation_residual = np.clip(modulation_residual, -0.075, 0.075)
        residual_cells.append(modulation_residual.astype(np.float32))
        encoded = np.clip((modulation_residual * MODULATION_ENCODE_SCALE + 0.5) * 255.0, 0, 255).astype(np.uint8)
        encoded_cells.append(Image.fromarray(encoded, "RGB"))
        stats.append({
            "linearMeanBefore": [round(float(v), 7) for v in mean],
            "linearMeanScale": [round(float(v), 7) for v in scale],
            "luminanceResidualMin": round(float(final_luma_ratio.min()), 6),
            "luminanceResidualMax": round(float(final_luma_ratio.max()), 6),
            "luminanceResidualMean": round(float(final_luma_ratio.mean()), 6),
            "encodedModulationMin": round(float(modulation_residual.min()), 6),
            "encodedModulationMax": round(float(modulation_residual.max()), 6),
            "encodedModulationMean": round(float(modulation_residual.mean()), 7),
        })
    return encoded_cells, residual_cells, stats


def scalar_microrelief_cells(
    rough_cells: list[Image.Image],
    ao_cells: list[Image.Image],
) -> tuple[list[Image.Image], list[dict[str, float]]]:
    """Pack one signed scalar residual; no donor tangent normal is retained."""
    encoded_cells: list[Image.Image] = []
    stats: list[dict[str, float]] = []
    for rough_cell, ao_cell in zip(rough_cells, ao_cells, strict=True):
        rough = np.asarray(rough_cell.convert("L"), dtype=np.float32) / 255.0
        ao = np.asarray(ao_cell.convert("L"), dtype=np.float32) / 255.0
        rough_residual = rough / max(float(rough.mean()), 0.01) - 1.0
        ao_residual = ao / max(float(ao.mean()), 0.01) - 1.0
        # Positive scalar means raised/rough mineral residual. Lower-than-mean
        # AO is a pore/cleft occlusion residual and therefore negative. Blend
        # offline once; the runtime does not reconstruct a donor normal or make
        # a roughness/AO channel split.
        scalar = rough_residual * 0.38 + ao_residual * 0.62
        smooth = gaussian_blur_channel(scalar.astype(np.float32), 0.65)
        scalar = smooth + (scalar - smooth) * 0.35
        scalar -= float(scalar.mean())
        scalar = np.clip(scalar, -0.10, 0.10)
        encoded = np.clip((scalar * SCALAR_ENCODE_SCALE + 0.5) * 255.0, 0, 255).astype(np.uint8)
        encoded_cells.append(Image.fromarray(encoded, "L"))
        stats.append({
            "roughnessSourceMean": round(float(rough.mean()), 6),
            "aoSourceMean": round(float(ao.mean()), 6),
            "scalarMin": round(float(scalar.min()), 6),
            "scalarMax": round(float(scalar.max()), 6),
            "scalarMean": round(float(scalar.mean()), 7),
        })
    return encoded_cells, stats


def paste_rgb_cells(cells: list[Image.Image]) -> Image.Image:
    atlas = Image.new("RGB", (ATLAS_W, ATLAS_H))
    for index, cell in enumerate(cells):
        atlas.paste(cell, ((index % COLS) * CELL_W, (index // COLS) * CELL_H))
    return atlas


def paste_scalar_cells(cells: list[Image.Image]) -> Image.Image:
    atlas = Image.new("L", (ATLAS_W, ATLAS_H))
    for index, cell in enumerate(cells):
        atlas.paste(cell, ((index % COLS) * CELL_W, (index // COLS) * CELL_H))
    return atlas


def cell_residual_correlations(residual_cells: list[np.ndarray]) -> dict[str, object]:
    vectors = []
    for residual in residual_cells:
        luma = (residual @ LUMA_WEIGHTS).reshape(-1)
        vectors.append((luma - float(luma.mean())) / max(float(luma.std()), 1e-6))
    pairs = []
    for a in range(16):
        for b in range(a + 1, 16):
            corr = float(np.mean(vectors[a] * vectors[b]))
            pairs.append({"a": a, "b": b, "correlation": round(corr, 6), "intentionalMirrorPair": False})
    ordinary = [p["correlation"] for p in pairs]
    return {
        "pairs": pairs,
        "ordinaryMedian": round(float(np.median(ordinary)), 6),
        "ordinaryMax": round(float(max(ordinary)), 6),
        "ordinaryMin": round(float(min(ordinary)), 6),
        "intentionalMirrorPairs": [],
    }


def main() -> None:
    diffuse = open_source("diffuse", "RGB")
    roughness = open_source("roughness", "L")
    ao = open_source("ao", "L")

    albedo_cells, residual_cells, albedo_stats = grade_albedo_cells(crop_cells(diffuse))
    scalar_cells, scalar_stats = scalar_microrelief_cells(crop_cells(roughness), crop_cells(ao))

    packed = paste_rgb_cells(albedo_cells).convert("RGBA")
    packed.putalpha(paste_scalar_cells(scalar_cells))

    OUT.mkdir(parents=True, exist_ok=True)
    out_name = "curved-bluestone-packed-atlas.webp"
    packed.save(OUT / out_name, "WEBP", quality=94, method=6)
    out_bytes = (OUT / out_name).read_bytes()
    out_sha = hashlib.sha256(out_bytes).hexdigest()
    gpu_bytes = round(ATLAS_W * ATLAS_H * 4 * 4 / 3)
    correlations = cell_residual_correlations(residual_cells)

    # Human-review contact sheet is evidence only and remains under ignored
    # .artifacts; it is never referenced by runtime or committed. The neutral
    # residual visualization is expectedly gray; runtime supplies bluestone color.
    REVIEW_DIR.mkdir(parents=True, exist_ok=True)
    sheet = Image.new("RGB", (4 * 148, 4 * 92), (22, 22, 22))
    for index, cell in enumerate(albedo_cells):
        sheet.paste(cell, ((index % 4) * 148 + 10, (index // 4) * 92 + 10))
    sheet.save(REVIEW_DIR / "curved-bluestone-contact-sheet.jpg", quality=92)

    manifest = {
        "id": "polyhaven-large_grey_tiles-curved-bluestone-interior-residual-single-fetch-v2",
        "sourcePage": SOURCE_PAGE,
        "license": "CC0/public domain (Poly Haven); provenance retained voluntarily",
        "licenseUrl": "https://polyhaven.com/license",
        "sourcePhysicalSizeMeters": [DONOR_TEXTURE_METERS, DONOR_TEXTURE_METERS],
        "sourceUse": "outdoor large-format mineral tile photogrammetry; only cleft/vein/pore/meso-relief residual is extracted inside donor interiors",
        "materialUncertainty": "Exact New Cabell curved terrace mineral species, slab dimensions, joint depth, roughness, and quarry remain unresolved/inferred; this donor does not claim exact species or construction.",
        "sources": {
            key: {
                "url": f"{BASE_URL}/{filename}",
                "md5": md5,
                "bytes": expected_bytes,
            }
            for key, (filename, md5, expected_bytes) in SOURCES.items()
        },
        "rejectedDonorPayloads": REJECTED_DONOR_PAYLOADS,
        "generationScript": "scripts/build-curved-bluestone-texture.py",
        "cropRectangles": [
            {
                "variant": index,
                **spec,
                "size": [CROP_W, CROP_H],
            }
            for index, spec in enumerate(CROP_SPECS)
        ],
        "rejectedAuditCandidates": REJECTED_AUDIT_CANDIDATES,
        "physicalCropSizeMeters": CROP_PHYSICAL_METERS,
        "runtimeTargetCellInteriorMeters": RUNTIME_CELL_METERS,
        "uniformScaleCorrectionPercent": round(SCALE_CORRECTION_PERCENT["chainageX"], 3),
        "axisScaleCorrectionPercent": {key: round(value, 3) for key, value in SCALE_CORRECTION_PERCENT.items()},
        "physicalScaleInference": "donor image visually spans approximately three 3 m large-format tiles per axis, so the 2048 px source is treated as 9 m; slab-interior target uses nominal unit/course dimensions minus the unchanged 10 mm joint",
        "cellOrdering": "variant = row-major 4x4 cell in one 512x256 atlas; x along curved chainage/slab length, y across course width",
        "grading": {
            "targetLinearMean": [round(float(v), 7) for v in TARGET_LINEAR_MEAN],
            "targetLinearLuminance": round(TARGET_LUMA, 7),
            "perCellMeanScaleClamp": [0.62, 1.9],
            "broadWeatheringLowPassBlurPixels": 4.0,
            "broadWeatheringAttenuation": 0.68,
            "mesoReliefBoost": 1.18,
            "microNoiseRetention": 0.20,
            "mesoBlurPixels": 0.9,
            "highlightCompressionThresholdLinear": 0.62,
            "highlightCompressionSlope": 0.42,
            "luminanceResidualCap": [0.88, 1.12],
            "runtimeResponseBakedOffline": "luminance residual * 0.64 blended 84% with unattenuated channel chroma residual at 16%; result neutralized around 0.5 linear byte data",
            "modulationEncodeScale": MODULATION_ENCODE_SCALE,
            "scalarEncodeScale": SCALAR_ENCODE_SCALE,
            "scalarMeaning": "positive=raised/rough mineral microrelief residual; negative=occluded cleft/pore residual; one signed scalar combines roughness 38% and inverted AO residual 62%",
            "scalarMicroNoiseRetention": 0.35,
            "albedoCells": albedo_stats,
            "scalarCells": scalar_stats,
        },
        "atlasCellCorrelation": correlations,
        "outputAtlas": {
            "file": out_name,
            "sha256": out_sha,
            "bytes": len(out_bytes),
            "dimensions": [ATLAS_W, ATLAS_H],
            "format": "RGBA8 WebP quality 94 method 6",
            "layout": "one 512x256 RGBA data atlas; RGB=final multiplicative albedo modulation residual encoded around 0.5, A=signed scalar microrelief/occlusion/roughness residual encoded around 0.5; 4x4 cells, each 128x64 px; no normal half and no second fetch",
            "textureColorSpace": "NoColorSpace linear data encoding; not a display color texture",
            "wrap": "clamp-to-edge",
            "minification": "mipmapped linear",
            "anisotropy": 1,
            "runtimeTextureFetchesPerCoveredFragment": 1,
        },
        "estimatedGpuMemoryBytesIncludingMipmaps": {"packedRgba8": gpu_bytes, "total": gpu_bytes},
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(json.dumps({"file": out_name, "bytes": len(out_bytes), "sha256": out_sha, "gpuBytes": gpu_bytes, "ordinaryCorrelationMedian": correlations["ordinaryMedian"]}, indent=2))


if __name__ == "__main__":
    main()
