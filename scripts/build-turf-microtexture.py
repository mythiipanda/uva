#!/usr/bin/env python3
"""Build the deterministic Grass001 turf micro/meso residual atlas.

The donor is ambientCG Grass001, a CC0 1.4 m x 1.4 m dense short-lawn donor.
This pipeline deliberately does not ship donor albedo: it mean-removes and
band-isolates luminance/chroma residuals, clamps their range, and packs them
into one small local WebP texture. Runtime hue, mowing, wear, season, fog, and
light remain owned by the existing material cascade.
"""
from __future__ import annotations

import hashlib
import io
import json
import urllib.request
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).resolve().parents[1]
CACHE_DIR = ROOT / ".artifacts/texture-source-cache/ambientcg-grass001"
REVIEW_DIR = ROOT / ".artifacts/r1turftex1/build-review"
OUT = ROOT / "public/assets/textures/turf"
ZIP_PATH = CACHE_DIR / "Grass001_1K-JPG.zip"
SOURCE_URL = "https://ambientcg.com/get?file=Grass001_1K-JPG.zip"
ASSET_PAGE = "https://ambientcg.com/view?id=Grass001"
EXPECTED_ZIP_SHA256 = "902f447a64171c8099589642d5bf2d1d6e52c40e94d957eb78eae722084b0cfb"
EXPECTED_ZIP_BYTES = 10_710_313  # 10710313 bytes
EXPECTED_COLOR_MD5 = "0bd7d54e229b5dd6d79a290ee5688358"
ATLAS_SIZE = 512
DONOR_SIZE = 1024
TILE_METERS = 1.4
OUTPUT_NAME = "grass001-microresidual-atlas.webp"

# Sigmas are in output-atlas texels. One output texel is 1.4/512 m = 2.734 mm.
# The micro band therefore centers on approximately 0.8-4 cm blade/tuft structure;
# the meso/broad-meso bands carry approximately 3-12 cm and 8-35 cm overlapping
# tuft structure. They are still microrelief/mesorelief, not a pasted macrotexture.
MICRO_SIGMA_TEXELS = 3.0
MESO_SIGMA_TEXELS = 12.0
BROAD_MESO_SIGMA_TEXELS = 36.0
CHROMA_SIGMA_TEXELS = 4.0
MICRO_RANGE = 0.55
MESO_RANGE = 0.18
CHROMA_RANGE = 0.055
BROAD_MESO_RANGE = 0.14


def srgb_to_linear(arr: np.ndarray) -> np.ndarray:
    return np.where(arr <= 0.04045, arr / 12.92, ((arr + 0.055) / 1.055) ** 2.4).astype(np.float32)


def fetch_donor() -> bytes:
    if not ZIP_PATH.exists():
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        request = urllib.request.Request(SOURCE_URL, headers={"User-Agent": "uva-simulator-turf-texture-pipeline/1.0"})
        with urllib.request.urlopen(request, timeout=90) as response:
            ZIP_PATH.write_bytes(response.read())
    data = ZIP_PATH.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    if len(data) != EXPECTED_ZIP_BYTES or digest != EXPECTED_ZIP_SHA256:
        raise SystemExit(f"Grass001 donor zip hash/size mismatch: {len(data)} bytes sha256 {digest}")
    return data


def encode_channel(residual: np.ndarray, range_value: float) -> tuple[np.ndarray, dict]:
    """Encode a zero-mean physical ratio residual in [0,1], centered at 0.5."""
    scaled = residual / range_value
    clipped = np.clip(scaled, -1.0, 1.0)
    encoded = np.clip(0.5 + clipped * 0.5, 0.0, 1.0)
    return (encoded * 255.0 + 0.5).astype(np.uint8), {
        "range": range_value,
        "inputMean": round(float(residual.mean()), 8),
        "inputStd": round(float(residual.std()), 8),
        "inputP01": round(float(np.percentile(residual, 1)), 8),
        "inputP99": round(float(np.percentile(residual, 99)), 8),
        "clipShare": round(float((np.abs(scaled) > 1.0).mean()), 8),
        "encodedMean": round(float(encoded.mean()), 8),
    }


def main() -> None:
    zip_bytes = fetch_donor()
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        color_bytes = zf.read("Grass001_1K-JPG_Color.jpg")
    if hashlib.md5(color_bytes).hexdigest() != EXPECTED_COLOR_MD5:
        raise SystemExit("Grass001 color member md5 mismatch")
    donor = Image.open(io.BytesIO(color_bytes)).convert("RGB")
    if donor.size != (DONOR_SIZE, DONOR_SIZE):
        raise SystemExit(f"unexpected Grass001 donor dimensions {donor.size}")

    # Lanczos downsampling is a low-pass integration step, not a scale-only
    # alias. The donor is seamlessly tileable; wrap-mode filters preserve that
    # property for every derived residual band.
    small = donor.resize((ATLAS_SIZE, ATLAS_SIZE), Image.Resampling.LANCZOS)
    rgb_srgb = np.asarray(small, dtype=np.float32) / 255.0
    rgb = srgb_to_linear(rgb_srgb)
    lum = rgb @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
    micro_low = ndimage.gaussian_filter(lum, MICRO_SIGMA_TEXELS, mode="wrap")
    meso_low = ndimage.gaussian_filter(lum, MESO_SIGMA_TEXELS, mode="wrap")
    broad_low = ndimage.gaussian_filter(lum, BROAD_MESO_SIGMA_TEXELS, mode="wrap")
    micro_ratio = (lum - micro_low) / np.maximum(micro_low, 0.025)
    meso_ratio = (micro_low - meso_low) / np.maximum(meso_low, 0.025)
    broad_ratio = (meso_low - broad_low) / np.maximum(broad_low, 0.025)
    # Positive chroma is green-dominant relative to the local red/blue carrier.
    chroma = rgb[:, :, 1] - (rgb[:, :, 0] + rgb[:, :, 2]) * 0.5
    chroma_low = ndimage.gaussian_filter(chroma, CHROMA_SIGMA_TEXELS, mode="wrap")
    chroma_residual = chroma - chroma_low

    # Remove any residual DC exactly after filtering. This is what prevents the
    # photographic donor from shifting the simulator's mean turf hue/luminance.
    micro_ratio = micro_ratio - float(micro_ratio.mean())
    meso_ratio = meso_ratio - float(meso_ratio.mean())
    broad_ratio = broad_ratio - float(broad_ratio.mean())
    chroma_residual = chroma_residual - float(chroma_residual.mean())

    r, micro_stats = encode_channel(micro_ratio, MICRO_RANGE)
    g, meso_stats = encode_channel(meso_ratio, MESO_RANGE)
    b, broad_stats = encode_channel(broad_ratio, BROAD_MESO_RANGE)
    a, chroma_stats = encode_channel(chroma_residual, CHROMA_RANGE)
    atlas_arr = np.dstack([r, g, b, a])
    atlas = Image.fromarray(atlas_arr, "RGBA")

    OUT.mkdir(parents=True, exist_ok=True)
    out_path = OUT / OUTPUT_NAME
    atlas.save(out_path, "WEBP", quality=80, method=6, exact=True)
    output_bytes = out_path.read_bytes()
    output_sha = hashlib.sha256(output_bytes).hexdigest()
    gpu_bytes = round(ATLAS_SIZE * ATLAS_SIZE * 4 * 4 / 3)

    # Tile-continuity and repetition diagnostics are build-time evidence. They
    # do not claim nonrepetition by themselves; runtime uses the documented
    # two-read rotated/offset blend over nonrepeating macro noise.
    arrf = atlas_arr.astype(np.float32) / 255.0
    edge_x = float(np.mean(np.abs(arrf[:, 0, :3] - arrf[:, -1, :3])))
    edge_y = float(np.mean(np.abs(arrf[0, :, :3] - arrf[-1, :, :3])))
    flat = arrf[:, :, 0].reshape(-1)
    autocorrs = {}
    for shift in (64, 128, 256):
        rolled = np.roll(arrf[:, :, 0], shift, axis=0).reshape(-1)
        autocorrs[f"verticalShift{shift}"] = round(float(np.corrcoef(flat, rolled)[0, 1]), 5)

    manifest = {
        "schemaVersion": 1,
        "name": "ambientcg-grass001-turf-microresidual-atlas-v1",
        "license": "CC0 1.0 Universal (ambientCG); no attribution required",
        "licenseUrl": "https://ambientcg.com/about/license/",
        "assetPage": ASSET_PAGE,
        "downloadUrl": SOURCE_URL,
        "donorSelection": {
            "selected": "Grass001",
            "reason": "Visual inspection of Grass001/003/004/005/008 chose Grass001 as the best physically dimensioned dense short-lawn donor: Grass004 reads too long/unmown at fiber scale, while Grass005 is visually cleaner but exposes no authored physical dimensions and therefore cannot satisfy exact-scale use. Grass001 still contains occasional broadleaf donor detail, so the runtime uses only restrained mean-removed residual rather than donor albedo.",
            "inspectedCandidates": ["Grass001", "Grass003", "Grass004", "Grass005", "Grass008"],
        },
        "physicalTileDimensionsMeters": [TILE_METERS, TILE_METERS],
        "physicalSizeSource": "ambientCG API dimensionX/dimensionY = 140 cm for Grass001",
        "input": {
            "zipSha256": hashlib.sha256(zip_bytes).hexdigest(),
            "zipBytes": len(zip_bytes),
            "colorMember": "Grass001_1K-JPG_Color.jpg",
            "colorMemberMd5": hashlib.md5(color_bytes).hexdigest(),
            "colorMemberBytes": len(color_bytes),
        },
        "transformations": [
            "decode donor sRGB color JPEG at 1024x1024",
            "low-pass Lanczos resize to 512x512; output texel pitch 2.734375 mm at the authored 1.4 m tile",
            f"convert sRGB to linear luminance; wrap-mode Gaussian micro band sigma {MICRO_SIGMA_TEXELS} texels",
            f"wrap-mode Gaussian meso band sigma {MESO_SIGMA_TEXELS} texels",
            f"wrap-mode Gaussian broad-meso band sigma {BROAD_MESO_SIGMA_TEXELS} texels",
            "subtract exact DC from every residual channel",
            "encode signed physical ratio residuals around 0.5 with bounded clipping",
            "pack R=micro luminance residual, G=meso luminance residual, B=broad-meso luminance residual, A=green chroma residual",
            "write lossy WebP quality 80 method 6 with exact alpha",
        ],
        "channelEncoding": {
            "r": f"micro luminance ratio residual divided by +/-{MICRO_RANGE}",
            "g": f"meso luminance ratio residual divided by +/-{MESO_RANGE}",
            "b": f"broad-meso luminance ratio residual divided by +/-{BROAD_MESO_RANGE}",
            "a": f"green-minus-red/blue chroma residual divided by +/-{CHROMA_RANGE}",
        },
        "colorGrading": {
            "meanAlbedoPreserved": True,
            "donorMeanRemoved": True,
            "micro": micro_stats,
            "chroma": chroma_stats,
            "meso": meso_stats,
            "broadMeso": broad_stats,
        },
        "runtimeUse": {
            "maximumTextureReadsPerFragment": 2,
            "shaderCostPerActiveFragment": "at most 2 mipmapped texture reads, 2 affine rotated/offset UV transforms, 1 low-frequency value-noise blend evaluation, explicit footprint LOD bias, residual decode, and multiplicative color/relief modulation; zero added draw calls triangles lights geometry or steady-state programs",
            "antiRepetition": "two same-scale rotated/offset samples blended by nonrepeating low-frequency world-space noise; no mirror tiles and no axis-aligned lattice pairing",
            "ownership": "measured Lawn corridor in the visible instanced turf color cascade only; off-Lawn vegetation, brick/mineral/soil, shrub, and global materials.solid remain inactive",
        },
        "atlas": {
            "file": OUTPUT_NAME,
            "width": ATLAS_SIZE,
            "height": ATLAS_SIZE,
            "bytes": len(output_bytes),
            "sha256": output_sha,
            "estimatedGpuMemoryBytesIncludingMipmaps": gpu_bytes,
            "wrapEdgeMeanAbsEncodedChannelDifference": {"x": round(edge_x, 6), "y": round(edge_y, 6)},
            "microChannelAutocorrelation": autocorrs,
        },
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    (OUT / "LICENSE.txt").write_text(
        "ambientCG Grass001 is distributed under CC0 1.0 Universal.\n"
        "Source: https://ambientcg.com/view?id=Grass001\n"
        "License: https://ambientcg.com/about/license/\n"
        "CC0 legal text: https://creativecommons.org/publicdomain/zero/1.0/legalcode\n"
    )

    REVIEW_DIR.mkdir(parents=True, exist_ok=True)
    donor.resize((256, 256), Image.Resampling.LANCZOS).save(REVIEW_DIR / "donor-downsample-preview.png")
    preview = np.clip((arrf[:, :, :3] - 0.5) * 2.0 + 0.5, 0, 1)
    Image.fromarray((preview * 255).astype(np.uint8), "RGB").save(REVIEW_DIR / "residual-channel-preview.png")
    print(json.dumps({"atlas": str(out_path), "bytes": len(output_bytes), "sha256": output_sha, "gpuBytes": gpu_bytes}, indent=2))


if __name__ == "__main__":
    main()
