#!/usr/bin/env python3
"""Build the R1 brick-detail atlas from ambientCG PavingStones114.

The source tile is outdoor photogrammetry with moss, leaves, and a few broken
units. UVA's covered colonnade needs the mineral microtexture but not those
outdoor artifacts, so this deterministic pipeline selects clean whole brick
units, converts moss/yellow-green hues toward brown mineral tones, warms the
albedo, and packs sixteen brick variants into aligned color/normal/ORM atlases.
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import urllib.request
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SOURCE_URL = "https://ambientcg.com/get?file=PavingStones114_1K-JPG.zip"
SOURCE_CACHE = ROOT / ".artifacts/texture-source-cache/PavingStones114_1K-JPG.zip"
SOURCE = Path(os.environ.get("UVA_PAVINGSTONES114_ZIP", SOURCE_CACHE))
EXPECTED_SHA256 = "fd41cca7d0e7e41fa8570dd38e6b254044942af3f45971b0cd81e4fecc9a0e35"
OUT = ROOT / "public/assets/textures/paving/pavingstones114"

# Clean whole-unit selections in the original 1024 px tile. `v` entries are
# vertical units and are rotated into the shared horizontal atlas orientation.
# Coordinates deliberately stay inside mortar joints; damaged units, leaves,
# heavy moss holes, and the scratched lower-right units are excluded.
BRICK_CROPS = [
    {"box": (576, 0, 704, 64), "orientation": "h"},
    {"box": (384, 64, 512, 128), "orientation": "h"},
    {"box": (128, 64, 256, 128), "orientation": "h"},
    {"box": (0, 704, 128, 768), "orientation": "h"},
    {"box": (256, 192, 384, 256), "orientation": "h"},
    {"box": (768, 192, 896, 256), "orientation": "h"},
    {"box": (64, 0, 192, 64), "orientation": "h"},
    {"box": (832, 256, 960, 320), "orientation": "h"},
    {"box": (384, 320, 512, 384), "orientation": "h"},
    {"box": (640, 320, 768, 384), "orientation": "h"},
    {"box": (192, 384, 320, 448), "orientation": "h"},
    {"box": (256, 448, 384, 512), "orientation": "h"},
    {"box": (768, 448, 896, 512), "orientation": "h"},
    {"box": (576, 512, 704, 576), "orientation": "h"},
    {"box": (128, 576, 256, 640), "orientation": "h"},
    {"box": (384, 576, 512, 640), "orientation": "h"},
]

COLOR_CELL_W = 128
COLOR_CELL_H = 64
DETAIL_CELL_W = 128
DETAIL_CELL_H = 64
COLS = 4
COLOR_ATLAS_W = 512
COLOR_ATLAS_H = 256
DETAIL_ATLAS_W = 512
DETAIL_ATLAS_H = 256


def read_zip_image(zf: zipfile.ZipFile, name: str) -> Image.Image:
    return Image.open(io.BytesIO(zf.read(name))).convert("RGB")


def grade_albedo(image: Image.Image) -> Image.Image:
    """Suppress outdoor moss hue while preserving mineral/unit variation."""
    arr = np.asarray(image.convert("HSV"), dtype=np.uint8).copy()
    h = arr[:, :, 0].astype(np.int16)
    s = arr[:, :, 1].astype(np.int16)
    # PIL hue is 0..255. The broad 25..90 band catches yellow-green moss in
    # joints and leaf litter without touching orange brick (~0..18).
    moss = (h >= 25) & (h <= 90) & (s > 18)
    arr[:, :, 0] = np.where(moss, 14, arr[:, :, 0]).astype(np.uint8)
    arr[:, :, 1] = np.where(moss, np.maximum(18, (s * 28) // 100), arr[:, :, 1]).astype(np.uint8)
    arr[:, :, 2] = np.where(moss, (arr[:, :, 2].astype(np.int16) * 88) // 100, arr[:, :, 2]).astype(np.uint8)
    rgb = np.asarray(Image.fromarray(arr, "HSV").convert("RGB"), dtype=np.float32)
    # Covered-colonnade grade: warm orange-brown mineral, less outdoor cyan/
    # purple cast, but not a monochrome wash. Values are intentionally small.
    rgb[:, :, 0] *= 1.055
    rgb[:, :, 1] *= 0.965
    rgb[:, :, 2] *= 0.875
    # Slight highlight compression keeps sunlit brick from blowing out while
    # retaining darker joint separation.
    rgb = np.where(rgb > 210.0, 210.0 + (rgb - 210.0) * 0.55, rgb)
    return Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8), "RGB")


def crop_unit(image: Image.Image, spec: dict, cell_w: int, cell_h: int) -> Image.Image:
    crop = image.crop(spec["box"])
    if spec["orientation"] == "v":
        crop = crop.rotate(-90, expand=True)
    # Crop edges are already inside joints; resize preserves physical aspect
    # approximately 2:1 and provides enough texel density for walking distance.
    return crop.resize((cell_w, cell_h), Image.Resampling.LANCZOS)


def make_atlas(image: Image.Image, width: int, height: int, cell_w: int, cell_h: int) -> Image.Image:
    out = Image.new(image.mode, (width, height))
    for index, spec in enumerate(BRICK_CROPS):
        unit = crop_unit(image, spec, cell_w, cell_h)
        x = (index % COLS) * cell_w
        y = (index // COLS) * cell_h
        out.paste(unit, (x, y))
    return out


def read_source() -> bytes:
    if not SOURCE.exists():
        if SOURCE != SOURCE_CACHE:
            raise SystemExit(f"source package not found: {SOURCE}")
        SOURCE_CACHE.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(SOURCE_URL, timeout=30) as response:
            SOURCE_CACHE.write_bytes(response.read())
    return SOURCE.read_bytes()


def main() -> None:
    data = read_source()
    digest = hashlib.sha256(data).hexdigest()
    if digest != EXPECTED_SHA256:
        raise SystemExit(f"source hash mismatch: {digest}")
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        color = read_zip_image(zf, "PavingStones114_1K-JPG_Color.jpg")
        normal = read_zip_image(zf, "PavingStones114_1K-JPG_NormalGL.jpg")
        roughness = Image.open(io.BytesIO(zf.read("PavingStones114_1K-JPG_Roughness.jpg"))).convert("L")
        ao = Image.open(io.BytesIO(zf.read("PavingStones114_1K-JPG_AmbientOcclusion.jpg"))).convert("L")

    graded = grade_albedo(color)
    color_atlas = make_atlas(graded, COLOR_ATLAS_W, COLOR_ATLAS_H, COLOR_CELL_W, COLOR_CELL_H)
    normal_atlas = make_atlas(normal, DETAIL_ATLAS_W, DETAIL_ATLAS_H, DETAIL_CELL_W, DETAIL_CELL_H)

    # Pack two browser-safe RGBA textures. Color RGB is sRGB albedo detail and
    # alpha is linear roughness; normal RGB is linear OpenGL tangent normal
    # and alpha is linear AO. WebP color management does not gamma-encode the
    # alpha channel, so these are safe scalar sidecar channels.
    ao_atlas = make_atlas(ao.convert("RGB"), DETAIL_ATLAS_W, DETAIL_ATLAS_H, DETAIL_CELL_W, DETAIL_CELL_H).getchannel("R")
    rough_atlas = make_atlas(roughness.convert("RGB"), DETAIL_ATLAS_W, DETAIL_ATLAS_H, DETAIL_CELL_W, DETAIL_CELL_H).getchannel("R")
    color_rough = color_atlas.convert("RGBA")
    color_rough.putalpha(rough_atlas)
    normal_ao = normal_atlas.convert("RGBA")
    normal_ao.putalpha(ao_atlas)

    OUT.mkdir(parents=True, exist_ok=True)
    packed = Image.new("RGBA", (DETAIL_ATLAS_W * 2, DETAIL_ATLAS_H))
    packed.paste(color_rough, (0, 0))
    packed.paste(normal_ao, (DETAIL_ATLAS_W, 0))
    packed.save(OUT / "brick-packed-atlas.webp", "WEBP", quality=88, method=6)

    files = ["brick-packed-atlas.webp"]
    manifest = {
        "id": "PavingStones114",
        "sourcePage": "https://ambientcg.com/view?id=PavingStones114",
        "sourcePackage": "https://ambientcg.com/get?file=PavingStones114_1K-JPG.zip",
        "license": "CC0 1.0 Universal (ambientCG); no attribution required, provenance retained voluntarily",
        "sourceSha256": EXPECTED_SHA256,
        "sourcePhysicalSizeMeters": [1.6, 1.6],
        "generationScript": "scripts/build-pavingstones114-texture.py",
        "outputAtlas": {
            "layout": "4x4 brick cells in each half; all cells 128x64 px in matching logical 512x256 half-atlases packed side by side into one 1024x256 texture; x follows brick length and y follows brick width",
            "units": "sixteen manually selected clean whole brick units from the source tile; moss hue graded toward brown mineral; leaves/damaged source units excluded",
            "runtimeBrickMeters": {"length": 0.225, "width": 0.095},
            "channels": {"leftHalf": "RGB=sRGB-encoded albedo detail, A=linear roughness", "rightHalf": "RGB=linear OpenGL tangent-space normal, A=linear ambient occlusion", "note": "one logical 1024x256 texture; the runtime shader manually decodes only the left-half color because the texture object must remain linear for normal/AO/roughness channels"},
            "files": {name: {"bytes": (OUT / name).stat().st_size} for name in files},
        },
        "estimatedGpuMemoryBytesIncludingMipmaps": {
            "packedRgba8": round(1024 * 256 * 4 * 4 / 3),
            "total": round(1024 * 256 * 4 * 4 / 3),
        },
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    (OUT / "LICENSE.txt").write_text(
        "ambientCG PavingStones114\n"
        "Source: https://ambientcg.com/view?id=PavingStones114\n"
        "License: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)\n"
        "The original package is not redistributed. This derived atlas is deterministic\n"
        "color-graded/cropped/resized WebP output generated by scripts/build-pavingstones114-texture.py.\n"
    )
    print(json.dumps(manifest["outputAtlas"]["files"], indent=2))


if __name__ == "__main__":
    main()
