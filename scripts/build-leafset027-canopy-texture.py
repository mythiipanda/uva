#!/usr/bin/env python3
"""Build the deterministic LeafSet027 four-tile photographic leaf-cluster atlas.

ambientCG LeafSet027 is a 90 cm x 90 cm photogrammetry leaf-set.  The runtime
owns canopy geometry and seasonal hue; this offline pipeline therefore extracts
individual donor silhouettes with the opacity map, strips most donor chroma,
and packs many small overlapping leaves into coherent cluster tiles.  No tile
is a single upscaled leaf plate.
"""
from __future__ import annotations

import hashlib
import io
import json
import math
import random
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).resolve().parents[1]
ZIP_PATH = Path("/home/ubuntu/uva-texture-sources/leafset-research/LeafSet027_1K-JPG.zip")
OUT = ROOT / "public/assets/textures/vegetation/leafset027-cluster"
EXPECTED_ZIP_SHA256 = "d11ec35227d921e422b69279a12b94dfbe65d2f168511d472fc97e530d961f0e"
EXPECTED_ZIP_BYTES = 4_685_585
SOURCE_URL = "https://ambientcg.com/get?file=LeafSet027_1K-JPG.zip"
TILE = 256
ATLAS = 512


def donor_member(zf: zipfile.ZipFile, name: str, mode: str) -> Image.Image:
    with zf.open(name) as handle:
        return Image.open(io.BytesIO(handle.read())).convert(mode)


def component_leaves(color: Image.Image, opacity: Image.Image) -> list[Image.Image]:
    op = np.asarray(opacity, dtype=np.uint8)
    labels, count = ndimage.label(op > 128)
    slices = ndimage.find_objects(labels)
    components: list[tuple[int, int, tuple[slice, slice]]] = []
    for index, box in enumerate(slices, start=1):
        if box is None:
            continue
        ys, xs = box
        area = int((labels[box] == index).sum())
        width = xs.stop - xs.start
        height = ys.stop - ys.start
        if area > 10_000 and width > 150 and height > 200:
            components.append((area, index, (ys, xs)))
    if len(components) < 9:
        raise SystemExit(f"LeafSet027 opacity segmentation found only {len(components)} large leaves")
    # Reading order is stable and independent of scipy's label ordering.
    components.sort(key=lambda entry: (entry[2][0].start // 320, entry[2][1].start))
    rgba_color = np.asarray(color, dtype=np.uint8)
    leaves: list[Image.Image] = []
    for _area, label, (ys, xs) in components[:9]:
        pad = 3
        y0 = max(0, ys.start - pad)
        y1 = min(op.shape[0], ys.stop + pad)
        x0 = max(0, xs.start - pad)
        x1 = min(op.shape[1], xs.stop + pad)
        mask = (labels[y0:y1, x0:x1] == label).astype(np.uint8) * 255
        # Restore the donor's antialiased opacity inside this component only;
        # neighboring leaves and photogrammetry specks are hard-excluded.
        alpha = np.where(mask > 0, op[y0:y1, x0:x1], 0).astype(np.uint8)
        leaf = np.dstack([rgba_color[y0:y1, x0:x1, :], alpha])
        leaves.append(Image.fromarray(leaf, "RGBA"))
    return leaves


def normalize_leaf_color(arr: np.ndarray) -> np.ndarray:
    """Compress donor yellow/brown chroma while preserving vein/value relief.

    Seasonal and species-neutral hue are owned downstream by vertex/instance
    color.  The donor supplies luminance grain, veins, edges, and silhouettes;
    only a small residue of its chromatic ratios remains so it cannot force a
    brown/orange species read onto the canopy.
    """
    rgb = arr[:, :, :3].astype(np.float32) / 255.0
    alpha = arr[:, :, 3] > 32
    lum = rgb @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
    if alpha.any():
        mean = float(lum[alpha].mean())
    else:
        mean = 0.55
    value = 0.58 + (lum - mean) * 0.68
    value = np.clip(value, 0.2, 0.96)
    safe_lum = np.maximum(lum, 0.035)
    ratio = rgb / safe_lum[:, :, None]
    ratio_mean = ratio[alpha].reshape(-1, 3).mean(axis=0) if alpha.any() else np.ones(3, dtype=np.float32)
    compressed_ratio = 1.0 + (ratio / np.maximum(ratio_mean, 0.05) - 1.0) * 0.08
    # Neutral byte ratios keep the donor as value/vein relief only. Vertex and
    # instance color own summer/autumn hue; even a mild green carrier can turn
    # red-maple multiplication muddy, so no species-scale chroma is reintroduced.
    base_ratio = np.ones(3, dtype=np.float32)
    out = value[:, :, None] * base_ratio.reshape(1, 1, 3) * compressed_ratio
    arr[:, :, :3] = np.clip(out * 255.0, 0, 255).astype(np.uint8)
    return arr


def transformed_leaf(leaf: Image.Image, target_width: float, angle: float) -> Image.Image:
    scale = target_width / leaf.width
    size = (max(4, int(round(leaf.width * scale))), max(4, int(round(leaf.height * scale))))
    resized = leaf.resize(size, Image.Resampling.LANCZOS)
    rotated = resized.rotate(angle, expand=True, resample=Image.Resampling.BICUBIC)
    arr = np.asarray(rotated).copy()
    arr = normalize_leaf_color(arr)
    # Compact soft rotational resampling into a mostly binary silhouette.  A
    # narrow antialiased rim remains, but there is no translucent haze field.
    a = arr[:, :, 3].astype(np.float32)
    arr[:, :, 3] = np.where(a < 64, 0, np.where(a > 176, 255, np.clip((a - 64) * 255 / 112, 0, 255))).astype(np.uint8)
    return Image.fromarray(arr, "RGBA")


def pack_tile(leaves: list[Image.Image], tile_index: int) -> tuple[Image.Image, dict]:
    rng = random.Random(f"leafset027-cluster-tile-{tile_index}")
    tile = Image.new("RGBA", (TILE, TILE), (0, 0, 0, 0))
    placements = []
    order = list(range(len(leaves)))
    rng.shuffle(order)
    count = 85 + tile_index % 2
    center_angle_step = rng.random() * 360.0
    for place_index in range(count):
        donor_index = order[place_index % len(order)]
        target_width = 41.0 + rng.random() * 20.0
        angle = rng.random() * 360.0
        piece = transformed_leaf(leaves[donor_index], target_width, angle)
        # Distribute many small donor leaves through the safe interior instead
        # of concentrating them in one cabbage-scale blob.  Golden-angle jitter
        # keeps overlaps branch-like while the margin preserves a transparent
        # outer rim after rotation.
        theta = center_angle_step + place_index * 2.399963229728653 + (rng.random() - 0.5) * 0.72
        radial = math.sqrt(rng.random()) * 100.0
        cx = TILE * 0.5 + np.cos(theta) * radial + (rng.random() - 0.5) * 18.0
        cy = TILE * 0.53 + np.sin(theta) * radial * 0.88 + (rng.random() - 0.5) * 18.0
        margin = max(piece.width, piece.height) * 0.5 + 18.0
        cx = min(TILE - margin, max(margin, cx))
        cy = min(TILE - margin, max(margin, cy))
        x = int(round(cx - piece.width * 0.5))
        y = int(round(cy - piece.height * 0.5))
        tile.alpha_composite(piece, (x, y))
        placements.append({
            "donorLeaf": donor_index,
            "widthTileWidths": round(target_width / TILE, 5),
            "heightTileWidths": round((target_width * leaves[donor_index].height / leaves[donor_index].width) / TILE, 5),
            "center": [round(cx / TILE, 5), round(cy / TILE, 5)],
            "rotationDegrees": round(angle, 4),
        })
    widths = sorted(float(p["widthTileWidths"]) for p in placements)
    return tile, {
        "placedLeaves": len(placements),
        "medianPlacedLeafWidthTileWidths": widths[len(widths) // 2] if len(widths) % 2 else (widths[len(widths)//2-1]+widths[len(widths)//2])/2,
        "maxPlacedLeafWidthTileWidths": max(widths),
        "placements": placements,
    }


def bleed_opaque_rgb(tile: Image.Image) -> Image.Image:
    """Fill transparent RGB with nearest opaque color without changing alpha.

    Linear filtering and mipmap generation sample RGB even where alpha is zero.
    Leaving those texels black creates a charred crust around every leaf hole;
    this dilation gives filtering a nearby leaf color while preserving the exact
    transparent silhouette and interior holes.
    """
    arr = np.asarray(tile).copy()
    alpha = arr[:, :, 3].copy()
    solid = alpha > 180
    if not solid.any():
        return tile
    non_solid = ~solid
    if non_solid.any():
        _, indices = ndimage.distance_transform_edt(non_solid, return_indices=True)
        for channel in range(3):
            arr[:, :, channel] = arr[indices[0], indices[1], channel]
    arr[:, :, 3] = alpha
    return Image.fromarray(arr, "RGBA")


def alpha_metrics(tile: Image.Image) -> dict:
    arr = np.asarray(tile)
    a = arr[:, :, 3]
    edge = int(TILE / 16)
    border = np.concatenate([
        a[:edge, :].ravel(), a[-edge:, :].ravel(), a[:, :edge].ravel(), a[:, -edge:].ravel(),
    ])
    transparent = arr[a == 0][:, :3]
    return {
        "transparentPaddingMeanRgb": [round(float(v), 4) for v in transparent.mean(axis=0)],
        "alphaAtLeast87Coverage": round(float((a >= 87).mean()), 6),
        "alphaGreaterThan180Coverage": round(float((a > 180).mean()), 6),
        "outerSixteenthTransparency": round(float((border < 13).mean()), 6),
        "binaryishAlphaCoverage": round(float(((a < 13) | (a > 242)).mean()), 6),
    }


def validate_metrics(tile_metrics: list[dict]) -> None:
    for index, metrics in enumerate(tile_metrics):
        failures = []
        if metrics["placedLeaves"] < 16: failures.append("fewer than 16 placed leaves")
        if not 0.10 <= metrics["medianPlacedLeafWidthTileWidths"] <= 0.24: failures.append("median leaf width out of range")
        if metrics["maxPlacedLeafWidthTileWidths"] > 0.30: failures.append("maximum leaf width out of range")
        if not 0.30 <= metrics["alphaAtLeast87Coverage"] <= 0.62: failures.append("alpha>=87 coverage out of range")
        if not 0.24 <= metrics["alphaGreaterThan180Coverage"] <= 0.56: failures.append("alpha>180 coverage out of range")
        if metrics["outerSixteenthTransparency"] < 0.85: failures.append("outer edge transparency too low")
        if metrics["binaryishAlphaCoverage"] < 0.82: failures.append("binary-ish alpha coverage too low")
        if min(metrics["transparentPaddingMeanRgb"]) < 80: failures.append("transparent RGB padding too dark")
        if failures:
            print("metrics-debug", index, metrics)
            raise SystemExit(f"tile {index}: " + ", ".join(failures))


def main() -> None:
    if not ZIP_PATH.exists():
        raise SystemExit(f"missing cached donor zip: {ZIP_PATH}")
    zip_bytes = ZIP_PATH.read_bytes()
    digest = hashlib.sha256(zip_bytes).hexdigest()
    if len(zip_bytes) != EXPECTED_ZIP_BYTES or digest != EXPECTED_ZIP_SHA256:
        raise SystemExit(f"LeafSet027 donor hash/size mismatch: {len(zip_bytes)} bytes sha256 {digest}")
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        color = donor_member(zf, "LeafSet027_1K-JPG_Color.jpg", "RGB")
        opacity = donor_member(zf, "LeafSet027_1K-JPG_Opacity.jpg", "L")
    leaves = component_leaves(color, opacity)
    atlas = Image.new("RGBA", (ATLAS, ATLAS), (0, 0, 0, 0))
    tile_metrics: list[dict] = []
    for tile_index in range(4):
        tile, metrics = pack_tile(leaves, tile_index)
        tile = bleed_opaque_rgb(tile)
        metrics.update(alpha_metrics(tile))
        tile_metrics.append(metrics)
        # Paste the complete tile rather than alpha-compositing it: the RGB in
        # transparent texels is intentional filter/dilation padding and must
        # survive atlas assembly as well as WebP encoding.
        atlas.paste(tile, ((tile_index % 2) * TILE, (tile_index // 2) * TILE))
    validate_metrics(tile_metrics)

    OUT.mkdir(parents=True, exist_ok=True)
    webp_path = OUT / "leafset027-cluster-atlas.webp"
    atlas.save(webp_path, "WEBP", quality=86, method=6, exact=True)
    payload = webp_path.read_bytes()
    if len(payload) > 384 * 1024:
        raise SystemExit(f"network payload too large: {len(payload)} bytes")
    webp_sha = hashlib.sha256(payload).hexdigest()
    license_text = (
        "ambientCG LeafSet027\n"
        f"Source: {SOURCE_URL}\n"
        "License: Creative Commons CC0 1.0 Universal\n"
        "The donor zip and JPEGs are not committed. This generated derivative atlas\n"
        "uses donor color and opacity only as leaf silhouette/relief structure; UVA\n"
        "Simulator runtime geometry, scale, seasonal color, and lighting remain\n"
        "owned by the simulator. Credit retained voluntarily even though CC0 does\n"
        "not require attribution.\n"
    )
    (OUT / "LICENSE-ambientCG-LeafSet027.txt").write_text(license_text)
    manifest = {
        "name": "leafset027-cluster-atlas",
        "source": {"url": SOURCE_URL, "license": "ambientCG CC0", "zipBytes": len(zip_bytes), "zipSha256": digest},
        "output": {"file": webp_path.name, "width": ATLAS, "height": ATLAS, "format": "RGBA WebP", "networkBytes": len(payload), "sha256": webp_sha, "gpuBytesIncludingMipmaps": 1_398_101},
        "tiles": tile_metrics,
    }
    (OUT / "leafset027-cluster-manifest.json").write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n")
    print(json.dumps({"atlas": str(webp_path), "bytes": len(payload), "sha256": webp_sha, "tiles": [{k:v for k,v in m.items() if k != "placements"} for m in tile_metrics]}, indent=2))


if __name__ == "__main__":
    main()
