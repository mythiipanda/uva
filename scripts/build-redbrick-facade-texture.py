#!/usr/bin/env python3
"""Build the encoded-facade red-brick detail atlas from Poly Haven red_brick.

The donor is a vertical outdoor weathered brick wall, but the runtime already
owns UVA's exact 0.240 m x 0.082 m running-bond lattice.  This pipeline
therefore extracts only clean brick interiors from the donor; it deliberately
excludes donor mortar joints, paint/stain concentrations, broken dark units,
and any wall-scale repetition.  The output is one mixed-channel WebP whose
left half is sRGB albedo + linear roughness and whose right half is OpenGL
tangent normal + linear AO.
"""
from __future__ import annotations

import hashlib
import json
import os
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
CACHE_DIR = ROOT / ".artifacts/texture-source-cache/red_brick"
OUT = ROOT / "public/assets/textures/facade/red-brick"
BASE_URL = "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/red_brick"
SOURCES = {
    "diffuse": ("red_brick_diff_1k.jpg", "6dea3a2b5a3185ff48d299d182c405a9f787129d79677792db6de4afd81c47f6"),
    "normal_gl": ("red_brick_nor_gl_1k.jpg", "99bd2c60dfdb02b011cc3551bd9ab51d9b0be2807e3ba8f7a53c8a4c945b2f87"),
    "roughness": ("red_brick_rough_1k.jpg", "9bc9ece8264eb53d6f290bd2950ece5e462f83ce9e65b945fb1caf9972973ab9"),
    "ao": ("red_brick_ao_1k.jpg", "cce94207a108753618c7b44fd8298eef0390764235529c8fbff3d92f2075d48b"),
}

# Fixed interior rectangles in the 1024x1024 donor.  Each box is a clean red
# brick interior only: x/y ranges were selected inside mortar joints and avoid
# the donor's white paint splash around x470-530/y360-420, yellow stains in the
# lower-left/lower-middle wall, dark burnt header units, and edge-cut partial
# bricks.  They are deliberately smaller than one donor unit so no donor joint
# or brick-edge lattice survives in the atlas. Their approximately 3.65:1
# width/height ratio matches the runtime mortar-inset brick interior, keeping
# donor mineral grain scale close to isotropic in physical metres.
BRICK_CROPS = [
    (60, 7, 184, 41),
    (140, 59, 264, 93),
    (400, 111, 520, 145),
    (900, 214, 1020, 248),
    (315, 265, 435, 299),
    (232, 316, 352, 350),
    (392, 419, 512, 453),
    (312, 470, 432, 504),
    (230, 521, 350, 555),
    (482, 572, 598, 606),
    (232, 623, 352, 657),
    (226, 725, 346, 759),
    (314, 776, 434, 810),
    (400, 878, 520, 912),
    (560, 929, 680, 963),
    (318, 980, 438, 1014),
]

CELL_W = 128
CELL_H = 64
COLS = 4
HALF_W = 512
ATLAS_W = 1024
ATLAS_H = 256
TARGET_SRGB_MEAN = np.array([0x95 / 255.0, 0x51 / 255.0, 0x41 / 255.0], dtype=np.float32)


def fetch(name: str, sha256: str) -> bytes:
    path = CACHE_DIR / name
    if not path.exists():
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        request = urllib.request.Request(f"{BASE_URL}/{name}", headers={"User-Agent": "uva-simulator-texture-pipeline/1.0"})
        with urllib.request.urlopen(request, timeout=45) as response:
            path.write_bytes(response.read())
    data = path.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    if digest != sha256:
        raise SystemExit(f"{name} hash mismatch: {digest}")
    return data


def open_source(name: str, mode: str) -> Image.Image:
    filename, sha256 = SOURCES[name]
    path = CACHE_DIR / filename
    fetch(filename, sha256)
    return Image.open(path).convert(mode)


def crop_cells(image: Image.Image) -> list[Image.Image]:
    return [image.crop(box).resize((CELL_W, CELL_H), Image.Resampling.LANCZOS) for box in BRICK_CROPS]


def paste_cells(cells: list[Image.Image], mode: str) -> Image.Image:
    atlas = Image.new(mode, (HALF_W, ATLAS_H))
    for index, cell in enumerate(cells):
        atlas.paste(cell, ((index % COLS) * CELL_W, (index // COLS) * CELL_H))
    return atlas


def grade_albedo_cells(cells: list[Image.Image]) -> list[Image.Image]:
    graded: list[Image.Image] = []
    for cell in cells:
        arr = np.asarray(cell.convert("RGB"), dtype=np.float32) / 255.0
        # Suppress yellow-green mortar/stain hue leakage before normalization.
        # The crop boxes are interiors, so this is intentionally conservative:
        # only strongly saturated yellow/green outliers are moved toward iron-
        # oxide red, while dark mineral variation remains untouched.
        mx = arr.max(axis=2)
        mn = arr.min(axis=2)
        chroma = mx - mn
        yellow_green = (arr[:, :, 1] > arr[:, :, 0] * 0.82) & (arr[:, :, 1] > arr[:, :, 2] * 1.08) & (chroma > 0.055)
        arr[yellow_green, 0] = arr[yellow_green, 1] * 1.18
        arr[yellow_green, 2] = arr[yellow_green, 1] * 0.68
        # Mean-normalize each extracted interior to the UVA warm-red reference
        # in byte space.  Residual pixel-to-pixel mineral variation is retained;
        # unit-to-unit tone/warmth remains owned by the existing shader hash.
        mean = arr.reshape(-1, 3).mean(axis=0)
        scale = TARGET_SRGB_MEAN / np.maximum(mean, 0.025)
        scale = np.clip(scale, 0.72, 1.38)
        arr *= scale.reshape(1, 1, 3)
        # Mild highlight compression keeps whitish paint-scale flecks from
        # becoming repeated donor fingerprints while preserving mineral pores.
        arr = np.where(arr > 0.82, 0.82 + (arr - 0.82) * 0.48, arr)
        graded.append(Image.fromarray(np.clip(arr * 255.0, 0, 255).astype(np.uint8), "RGB"))
    return graded


def clean_normal_cells(cells: list[Image.Image]) -> list[Image.Image]:
    """Preserve grain microrelief while suppressing donor damage/joint spikes.

    Large angular deviations in this donor are dominated by chipped arrises,
    residual joint curvature, paint-scale contamination, or photogrammetry
    holes rather than matte mineral pores.  Soft-clipping only that tail keeps
    the fine brick grain but prevents a distinctive donor gouge from repeating
    across UVA units.  Z is reconstructed so the tangent normal remains unit
    length in linear bytes.
    """
    cleaned: list[Image.Image] = []
    for cell in cells:
        arr = np.asarray(cell.convert("RGB"), dtype=np.float32) / 255.0
        vec = arr * 2.0 - 1.0
        xy = vec[:, :, :2]
        mag = np.linalg.norm(xy, axis=2, keepdims=True)
        limit = 0.26
        scale = np.ones_like(mag)
        over = mag > limit
        scale[over] = (limit + (mag[over] - limit) * 0.22) / np.maximum(mag[over], 0.0001)
        xy *= scale
        z = np.sqrt(np.clip(1.0 - xy[:, :, 0] ** 2 - xy[:, :, 1] ** 2, 0.18, 1.0))
        vec = np.concatenate([xy, z[:, :, None]], axis=2)
        encoded = np.clip((vec * 0.5 + 0.5) * 255.0, 0, 255).astype(np.uint8)
        cleaned.append(Image.fromarray(encoded, "RGB"))
    return cleaned


def main() -> None:
    diffuse = open_source("diffuse", "RGB")
    normal = open_source("normal_gl", "RGB")
    roughness = open_source("roughness", "L")
    ao = open_source("ao", "L")

    albedo_atlas = paste_cells(grade_albedo_cells(crop_cells(diffuse)), "RGB")
    normal_atlas = paste_cells(clean_normal_cells(crop_cells(normal)), "RGB")
    rough_atlas = paste_cells(crop_cells(roughness.convert("RGB")), "RGB").getchannel("R")
    ao_atlas = paste_cells(crop_cells(ao.convert("RGB")), "RGB").getchannel("R")

    color_rough = albedo_atlas.convert("RGBA")
    color_rough.putalpha(rough_atlas)
    normal_ao = normal_atlas.convert("RGBA")
    normal_ao.putalpha(ao_atlas)
    packed = Image.new("RGBA", (ATLAS_W, ATLAS_H))
    packed.paste(color_rough, (0, 0))
    packed.paste(normal_ao, (HALF_W, 0))

    OUT.mkdir(parents=True, exist_ok=True)
    out_name = "red-brick-packed-atlas.webp"
    packed.save(OUT / out_name, "WEBP", quality=92, method=6)
    out_bytes = (OUT / out_name).read_bytes()
    out_sha = hashlib.sha256(out_bytes).hexdigest()
    gpu_bytes = round(ATLAS_W * ATLAS_H * 4 * 4 / 3)

    manifest = {
        "id": "polyhaven-red_brick-facade-interior-v1",
        "sourcePage": "https://polyhaven.com/a/red_brick",
        "license": "CC0/public domain (Poly Haven); provenance retained voluntarily",
        "licenseUrl": "https://polyhaven.com/license",
        "sourcePhysicalSizeMeters": [1.4, 1.4],
        "sourceUse": "vertical outdoor weathered wall brick photogrammetry; only clean brick interiors are extracted",
        "sources": {
            key: {
                "url": f"{BASE_URL}/{filename}",
                "sha256": sha256,
                "bytes": len((CACHE_DIR / filename).read_bytes()),
                "md5": {"red_brick_diff_1k.jpg": "269e69449755abd1ede473e634b670e7", "red_brick_nor_gl_1k.jpg": "3a49f27fb909b2db794f60bf1ce6659f", "red_brick_rough_1k.jpg": "7ffbf7a7d2e0cff0a9c5f8848f9fada2", "red_brick_ao_1k.jpg": "bd029dea6dbd513dc165eb2502fb4816"}[filename],
            }
            for key, (filename, sha256) in SOURCES.items()
        },
        "checksumNote": "SHA256 values are the verified bytes fetched from the current Poly Haven CDN endpoints during lane generation. Current Poly Haven API md5/size metadata matches these files; the older audit diffuse SHA256 did not match the current CDN object.",
        "generationScript": "scripts/build-redbrick-facade-texture.py",
        "cropRectanglesXYXY": BRICK_CROPS,
        "grading": {
            "targetSrgbMeanHex": "955141",
            "perCellMeanScaleClamp": [0.72, 1.38],
            "yellowGreenOutlierSuppression": "strongly saturated yellow/green pixels moved toward iron-oxide red",
            "highlightCompressionThreshold01": 0.82,
            "normalTangentXySoftClip": 0.26,
        },
        "outputAtlas": {
            "file": out_name,
            "sha256": out_sha,
            "bytes": len(out_bytes),
            "dimensions": [ATLAS_W, ATLAS_H],
            "layout": "4x4 cells in each 512x256 half; every cell 128x64 px; left half RGB=sRGB albedo detail/A=linear roughness, right half RGB=linear OpenGL tangent normal/A=linear AO",
            "runtimeBrickMeters": {"unitLength": 0.24, "courseHeight": 0.082, "mortarHalfWidth": 0.005},
            "textureColorSpace": "NoColorSpace; shader manually decodes only left-half albedo",
        },
        "estimatedGpuMemoryBytesIncludingMipmaps": {"packedRgba8": gpu_bytes, "total": gpu_bytes},
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    (OUT / "LICENSE.txt").write_text(
        "Poly Haven red_brick\n"
        "Source: https://polyhaven.com/a/red_brick\n"
        "License: CC0/public domain (https://polyhaven.com/license)\n"
        "Original donor images are not redistributed. This derived atlas is deterministic\n"
        "cropped/graded/resized WebP output generated by scripts/build-redbrick-facade-texture.py.\n"
    )
    print(json.dumps({"file": out_name, "bytes": len(out_bytes), "sha256": out_sha, "gpuBytes": gpu_bytes}, indent=2))


if __name__ == "__main__":
    main()
