#!/usr/bin/env python3
"""Build the central unit-paver photographic mineral residual atlas.

Poly Haven stone_pavers is a weathered outdoor mineral-paver donor.  The
runtime already owns UVA's central unit lattice and joints, so this pipeline
extracts only mortar-free interior rectangles, mean-normalizes them to the
existing warm central paver family, clamps residual luminance, and packs the
result as bounded residual detail.  Donor images are cached only under the
ignored .artifacts directory and are never committed.
"""
from __future__ import annotations

import hashlib
import json
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
CACHE_DIR = ROOT / ".artifacts/texture-source-cache/stone_pavers"
REVIEW_DIR = ROOT / ".artifacts/central-unit-paver-review"
OUT = ROOT / "public/assets/textures/paving/central-unit-paver"
BASE_URL = "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/stone_pavers"
SOURCE_PAGE = "https://polyhaven.com/a/stone_pavers"

SOURCES = {
    "diffuse": ("stone_pavers_diff_1k.jpg", "f4105e343506abd2fbeca014fe62c22a", 772390),
    "normal_gl": ("stone_pavers_nor_gl_1k.jpg", "bcc54ee7f372d58789b28fbc56c0f417", 910668),
    "roughness": ("stone_pavers_rough_1k.jpg", "6f3da8f919c76cc62e8796dd39e2aba5", 425066),
    "ao": ("stone_pavers_ao_1k.jpg", "735690d7bb4ffe213b246793aa9bbdf6", 711871),
}

# The first twelve entries are distinct donor-interior crops selected from the
# audit candidate pool.  Lower-row audit candidates near y830/y850 are rejected
# because their continuous vertical donor joints/arrises are visible.  The
# remaining paired candidates overlap spatially in the donor but are distinct
# interior rectangles; four final variants are explicit mirrored+offset
# derivatives, with tangent-normal x/y signs corrected offline.
CROP_SPECS = [
    {"origin": [140, 35], "auditCandidate": [140, 35]},
    {"origin": [480, 35], "auditCandidate": [480, 35]},
    {"origin": [156, 96], "auditCandidate": [140, 80], "move": [16, 16], "moveReason": "reduce overlap with paired upper crop while remaining inside the same donor interior"},
    {"origin": [464, 96], "auditCandidate": [480, 80], "move": [-16, 16], "moveReason": "reduce overlap with paired upper crop while remaining inside the same donor interior"},
    {"origin": [300, 300], "auditCandidate": [300, 300]},
    {"origin": [625, 300], "auditCandidate": [625, 300]},
    {"origin": [316, 366], "auditCandidate": [300, 350], "move": [16, 16], "moveReason": "reduce overlap with paired upper crop while remaining inside the same donor interior"},
    {"origin": [609, 366], "auditCandidate": [625, 350], "move": [-16, 16], "moveReason": "reduce overlap with paired upper crop while remaining inside the same donor interior"},
    {"origin": [120, 550], "auditCandidate": [120, 550]},
    {"origin": [460, 550], "auditCandidate": [460, 550]},
    {"origin": [136, 616], "auditCandidate": [120, 600], "move": [16, 16], "moveReason": "reduce overlap with paired upper crop while remaining inside the same donor interior"},
    {"origin": [444, 616], "auditCandidate": [460, 600], "move": [-16, 16], "moveReason": "reduce overlap with paired upper crop while remaining inside the same donor interior"},
    {"origin": [148, 43], "derivedFrom": 0, "mirror": "x", "note": "horizontal mirrored and +8px offset derivative; tangent-normal x inverted offline"},
    {"origin": [472, 88], "derivedFrom": 3, "mirror": "y", "note": "vertical mirrored and +8/-8px offset derivative; tangent-normal y inverted offline"},
    {"origin": [308, 358], "derivedFrom": 6, "mirror": "xy", "note": "both-axis mirrored and -8/-8px offset derivative; tangent-normal x/y inverted offline"},
    {"origin": [452, 608], "derivedFrom": 11, "mirror": "x", "note": "horizontal mirrored and +8/-8px offset derivative; tangent-normal x inverted offline"},
]

REJECTED_AUDIT_CANDIDATES = [
    {"origin": [20, 830], "reason": "continuous vertical donor joint/arris inside crop"},
    {"origin": [350, 830], "reason": "continuous vertical donor joint/arris and bottom-row bevel risk inside crop"},
    {"origin": [680, 830], "reason": "continuous vertical donor joint/arris inside crop"},
    {"origin": [190, 850], "reason": "bottom-row edge/bevel and vertical joint risk inside crop"},
]

CROP_W = 320
CROP_H = 160
CELL_W = 128
CELL_H = 64
COLS = 4
HALF_W = 512
ATLAS_W = 1024
ATLAS_H = 256
DONOR_TILE_METERS = 2.0
CROP_PHYSICAL_METERS = [CROP_W / 1024 * DONOR_TILE_METERS, CROP_H / 1024 * DONOR_TILE_METERS]
RUNTIME_CELL_METERS = [0.6432, 0.3216]
RESIZE_FACTOR = RUNTIME_CELL_METERS[0] / CROP_PHYSICAL_METERS[0]
TARGET_LINEAR_MEAN = np.array([0.2269658735, 0.0822827071, 0.0630100177], dtype=np.float32)
TARGET_LUMA = float(np.dot(TARGET_LINEAR_MEAN, np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)))


def srgb_to_linear(arr: np.ndarray) -> np.ndarray:
    return np.where(arr <= 0.04045, arr / 12.92, ((arr + 0.055) / 1.055) ** 2.4).astype(np.float32)


def linear_to_srgb(arr: np.ndarray) -> np.ndarray:
    arr = np.clip(arr, 0.0, 1.0)
    return np.where(arr <= 0.0031308, arr * 12.92, 1.055 * (arr ** (1.0 / 2.4)) - 0.055)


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


def mirror_image(image: Image.Image, mirror: str | None) -> Image.Image:
    if mirror in {"x", "xy"}:
        image = image.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    if mirror in {"y", "xy"}:
        image = image.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
    return image


def crop_cells(image: Image.Image) -> list[Image.Image]:
    cells: list[Image.Image] = []
    for spec in CROP_SPECS:
        x, y = spec["origin"]
        cell = image.crop((x, y, x + CROP_W, y + CROP_H))
        cell = mirror_image(cell, spec.get("mirror"))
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


def grade_albedo_cells(cells: list[Image.Image]) -> tuple[list[Image.Image], list[dict[str, object]]]:
    graded: list[Image.Image] = []
    stats: list[dict[str, object]] = []
    for cell in cells:
        srgb = np.asarray(cell.convert("RGB"), dtype=np.float32) / 255.0
        arr = srgb_to_linear(srgb)
        mean = arr.reshape(-1, 3).mean(axis=0)
        scale = TARGET_LINEAR_MEAN / np.maximum(mean, 0.01)
        scale = np.clip(scale, 0.62, 1.9)
        arr *= scale.reshape(1, 1, 3)
        # Split donor residual into broad weathering, meso mineral relief, and
        # pixel-scale noise. Broad donor stains are attenuated hardest; meso
        # pore/aggregate structure is preserved with a slight boost; sub-pixel/
        # one-pixel donor noise is restrained so the runtime does not read as
        # sandpaper or salt speckle. All filtering stays inside each cropped
        # unit interior and never creates a continuous macrotexture or lattice.
        broad_pass = np.empty_like(arr)
        meso_pass = np.empty_like(arr)
        for channel in range(3):
            broad_source = gaussian_blur_channel(arr[:, :, channel], 4.0)
            meso_source = gaussian_blur_channel(arr[:, :, channel], 0.9)
            broad_pass[:, :, channel] = broad_source - TARGET_LINEAR_MEAN[channel]
            meso_pass[:, :, channel] = meso_source - broad_source
        micro_residual = arr - np.stack([gaussian_blur_channel(arr[:, :, channel], 0.9) for channel in range(3)], axis=2)
        arr = TARGET_LINEAR_MEAN.reshape(1, 1, 3) + broad_pass * 0.45 + meso_pass * 1.12 + micro_residual * 0.25
        # Compress isolated bright donor dust/mineral flecks before enforcing
        # the hard luminance-residual cap, preventing salt-like white speckle
        # without flattening aggregate/pore contrast.
        arr = np.where(arr > 0.62, 0.62 + (arr - 0.62) * 0.42, arr)
        luma = arr @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
        ratio = luma / max(TARGET_LUMA, 0.0001)
        clamped_ratio = np.clip(ratio, 0.82, 1.18)
        arr *= (clamped_ratio / np.maximum(ratio, 0.0001))[:, :, None]
        # Renormalize once after compression. This keeps the donor responsible
        # only for zero-mean interior residual; runtime unit hash remains the
        # tone owner.
        mean2 = arr.reshape(-1, 3).mean(axis=0)
        arr *= (TARGET_LINEAR_MEAN / np.maximum(mean2, 0.01)).reshape(1, 1, 3)
        luma2 = arr @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
        ratio2 = luma2 / max(TARGET_LUMA, 0.0001)
        arr *= (np.clip(ratio2, 0.82, 1.18) / np.maximum(ratio2, 0.0001))[:, :, None]
        encoded = np.clip(linear_to_srgb(arr) * 255.0, 0, 255).astype(np.uint8)
        graded.append(Image.fromarray(encoded, "RGB"))
        final_luma_ratio = (arr @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)) / TARGET_LUMA
        stats.append({
            "linearMeanBefore": [round(float(v), 7) for v in mean],
            "linearMeanScale": [round(float(v), 7) for v in scale],
            "luminanceResidualMin": round(float(final_luma_ratio.min()), 6),
            "luminanceResidualMax": round(float(final_luma_ratio.max()), 6),
            "luminanceResidualMean": round(float(final_luma_ratio.mean()), 6),
        })
    return graded, stats


def clean_normal_cells(cells: list[Image.Image]) -> list[Image.Image]:
    cleaned: list[Image.Image] = []
    for spec, cell in zip(CROP_SPECS, cells, strict=True):
        arr = np.asarray(cell.convert("RGB"), dtype=np.float32) / 255.0
        vec = arr * 2.0 - 1.0
        mirror = spec.get("mirror")
        if mirror in {"x", "xy"}:
            vec[:, :, 0] *= -1.0
        if mirror in {"y", "xy"}:
            vec[:, :, 1] *= -1.0
        xy = vec[:, :, :2]
        mag = np.linalg.norm(xy, axis=2, keepdims=True)
        limit = 0.32
        scale = np.ones_like(mag)
        over = mag > limit
        scale[over] = (limit + (mag[over] - limit) * 0.24) / np.maximum(mag[over], 0.0001)
        xy *= scale
        z = np.sqrt(np.clip(1.0 - xy[:, :, 0] ** 2 - xy[:, :, 1] ** 2, 0.2, 1.0))
        vec = np.concatenate([xy, z[:, :, None]], axis=2)
        encoded = np.clip((vec * 0.5 + 0.5) * 255.0, 0, 255).astype(np.uint8)
        cleaned.append(Image.fromarray(encoded, "RGB"))
    return cleaned


def normalize_scalar_cells(cells: list[Image.Image], target_mean: float, low: float, high: float) -> tuple[list[Image.Image], list[dict[str, float]]]:
    normalized: list[Image.Image] = []
    stats: list[dict[str, float]] = []
    for cell in cells:
        arr = np.asarray(cell.convert("L"), dtype=np.float32) / 255.0
        source_mean = float(arr.mean())
        arr = np.clip(arr - source_mean + target_mean, low, high)
        normalized.append(Image.fromarray(np.clip(arr * 255.0, 0, 255).astype(np.uint8), "L"))
        stats.append({"sourceMean": round(source_mean, 6), "targetMean": target_mean, "outputMin": round(float(arr.min()), 6), "outputMax": round(float(arr.max()), 6)})
    return normalized, stats


def paste_rgb_cells(cells: list[Image.Image]) -> Image.Image:
    atlas = Image.new("RGB", (HALF_W, ATLAS_H))
    for index, cell in enumerate(cells):
        atlas.paste(cell, ((index % COLS) * CELL_W, (index // COLS) * CELL_H))
    return atlas


def paste_scalar_cells(cells: list[Image.Image]) -> Image.Image:
    atlas = Image.new("L", (HALF_W, ATLAS_H))
    for index, cell in enumerate(cells):
        atlas.paste(cell, ((index % COLS) * CELL_W, (index // COLS) * CELL_H))
    return atlas


def cell_luminance_correlations(albedo_cells: list[Image.Image]) -> dict[str, object]:
    vectors = []
    for cell in albedo_cells:
        arr = srgb_to_linear(np.asarray(cell.convert("RGB"), dtype=np.float32) / 255.0)
        luma = (arr @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)).reshape(-1)
        vectors.append((luma - float(luma.mean())) / max(float(luma.std()), 1e-6))
    pairs = []
    mirror_pairs = set()
    for index, spec in enumerate(CROP_SPECS):
        if "derivedFrom" in spec:
            mirror_pairs.add(tuple(sorted((index, int(spec["derivedFrom"])))))
    for a in range(16):
        for b in range(a + 1, 16):
            corr = float(np.mean(vectors[a] * vectors[b]))
            pairs.append({"a": a, "b": b, "correlation": round(corr, 6), "intentionalMirrorPair": tuple(sorted((a, b))) in mirror_pairs})
    ordinary = [p["correlation"] for p in pairs if not p["intentionalMirrorPair"]]
    return {
        "pairs": pairs,
        "ordinaryMedian": round(float(np.median(ordinary)), 6),
        "ordinaryMax": round(float(max(ordinary)), 6),
        "ordinaryMin": round(float(min(ordinary)), 6),
        "intentionalMirrorPairs": [sorted(list(pair)) for pair in sorted(mirror_pairs)],
    }


def main() -> None:
    diffuse = open_source("diffuse", "RGB")
    normal = open_source("normal_gl", "RGB")
    roughness = open_source("roughness", "L")
    ao = open_source("ao", "L")

    albedo_cells, albedo_stats = grade_albedo_cells(crop_cells(diffuse))
    normal_cells = clean_normal_cells(crop_cells(normal))
    rough_cells, rough_stats = normalize_scalar_cells(crop_cells(roughness), 0.90, 0.68, 1.0)
    ao_cells, ao_stats = normalize_scalar_cells(crop_cells(ao), 0.94, 0.72, 1.0)

    albedo_atlas = paste_rgb_cells(albedo_cells)
    normal_atlas = paste_rgb_cells(normal_cells)
    rough_atlas = paste_scalar_cells(rough_cells)
    ao_atlas = paste_scalar_cells(ao_cells)

    color_rough = albedo_atlas.convert("RGBA")
    color_rough.putalpha(rough_atlas)
    normal_ao = normal_atlas.convert("RGBA")
    normal_ao.putalpha(ao_atlas)
    packed = Image.new("RGBA", (ATLAS_W, ATLAS_H))
    packed.paste(color_rough, (0, 0))
    packed.paste(normal_ao, (HALF_W, 0))

    OUT.mkdir(parents=True, exist_ok=True)
    out_name = "central-unit-paver-packed-atlas.webp"
    packed.save(OUT / out_name, "WEBP", quality=92, method=6)
    out_bytes = (OUT / out_name).read_bytes()
    out_sha = hashlib.sha256(out_bytes).hexdigest()
    gpu_bytes = round(ATLAS_W * ATLAS_H * 4 * 4 / 3)
    correlations = cell_luminance_correlations(albedo_cells)

    # Human-review contact sheet is evidence only and remains under ignored
    # .artifacts; it is never referenced by runtime or committed.
    REVIEW_DIR.mkdir(parents=True, exist_ok=True)
    sheet = Image.new("RGB", (4 * 148, 4 * 92), (22, 22, 22))
    for index, cell in enumerate(albedo_cells):
        sheet.paste(cell, ((index % 4) * 148 + 10, (index // 4) * 92 + 10))
    sheet.save(REVIEW_DIR / "central-unit-paver-contact-sheet.jpg", quality=92)

    manifest = {
        "id": "polyhaven-stone_pavers-central-unit-interior-residual-v1",
        "sourcePage": SOURCE_PAGE,
        "license": "CC0/public domain (Poly Haven); provenance retained voluntarily",
        "licenseUrl": "https://polyhaven.com/license",
        "sourcePhysicalSizeMeters": [DONOR_TILE_METERS, DONOR_TILE_METERS],
        "sourceUse": "outdoor weathered mineral paver photogrammetry; only pore/aggregate/meso-relief residual is extracted inside donor interiors",
        "materialUncertainty": "Exact open-Lawn unit material composition, bond, dimensions, and mortar width remain unresolved/inferred; this donor does not claim clay/concrete/stone species or exact unit composition.",
        "sources": {
            key: {
                "url": f"{BASE_URL}/{filename}",
                "md5": md5,
                "bytes": expected_bytes,
            }
            for key, (filename, md5, expected_bytes) in SOURCES.items()
        },
        "generationScript": "scripts/build-central-unit-paver-texture.py",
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
        "uniformScaleCorrectionPercent": round(RESIZE_FACTOR * 100, 3),
        "cellOrdering": "variant = row-major 4x4 cell in each logical 512x256 half; x along chainage/brick length, y across row width",
        "grading": {
            "targetLinearMean": [round(float(v), 7) for v in TARGET_LINEAR_MEAN],
            "targetLinearLuminance": round(TARGET_LUMA, 7),
            "perCellMeanScaleClamp": [0.62, 1.9],
            "broadWeatheringLowPassBlurPixels": 4.0,
            "broadWeatheringAttenuation": 0.55,
            "mesoReliefBoost": 1.12,
            "microNoiseRetention": 0.25,
            "mesoBlurPixels": 0.9,
            "highlightCompressionThresholdLinear": 0.62,
            "highlightCompressionSlope": 0.42,
            "luminanceResidualCap": [0.82, 1.18],
            "normalTangentXySoftClip": 0.32,
            "roughnessTargetMean": 0.90,
            "aoTargetMean": 0.94,
            "albedoCells": albedo_stats,
            "roughnessCells": rough_stats,
            "aoCells": ao_stats,
        },
        "atlasCellCorrelation": correlations,
        "outputAtlas": {
            "file": out_name,
            "sha256": out_sha,
            "bytes": len(out_bytes),
            "dimensions": [ATLAS_W, ATLAS_H],
            "format": "RGBA8 WebP quality 92 method 6",
            "layout": "two logical 512x256 halves; left RGB=sRGB albedo residual/A=linear roughness-like scalar, right RGB=linear OpenGL tangent normal/A=linear AO; 4x4 cells per half, each 128x64 px",
            "textureColorSpace": "NoColorSpace; shader manually decodes only left-half albedo",
            "wrap": "clamp-to-edge",
            "minification": "mipmapped linear",
            "anisotropy": 4,
        },
        "estimatedGpuMemoryBytesIncludingMipmaps": {"packedRgba8": gpu_bytes, "total": gpu_bytes},
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(json.dumps({"file": out_name, "bytes": len(out_bytes), "sha256": out_sha, "gpuBytes": gpu_bytes, "ordinaryCorrelationMedian": correlations["ordinaryMedian"]}, indent=2))


if __name__ == "__main__":
    main()
