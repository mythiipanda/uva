import { classifyPlacePresentation, type PlaceFeatureKind } from "@/game/world/place-presentation";
import type { MapFeature, MapView, WorldMapModel } from "./mapGeometry";

export interface MapLabelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MapLabel {
  key: string;
  text: string;
  x: number;
  y: number;
  tier: "major-road" | "minor-road" | "path" | "water" | "area" | "building";
  fontSize: number;
  weight: number;
  opacity: number;
  italic: boolean;
  uppercase: boolean;
  letterSpacing: number;
}

interface LabelCandidate extends MapLabel {
  priority: number;
  widthPx: number;
  heightPx: number;
}

function lineBucket(feature: MapFeature): string {
  if (feature.kind === "road") return (feature.width ?? 0) >= 5.5 ? "road-major" : "road-minor";
  return feature.kind;
}

function featureLabelPoint(feature: MapFeature): { x: number; y: number } {
  return {
    x: feature.labelX ?? (feature.bbox.minX + feature.bbox.maxX) / 2,
    y: feature.labelY ?? (feature.bbox.minY + feature.bbox.maxY) / 2,
  };
}

function overlaps(a: MapLabelBox, b: MapLabelBox, padding: number): boolean {
  return !(
    a.x + a.width / 2 + padding < b.x - b.width / 2 ||
    b.x + b.width / 2 + padding < a.x - a.width / 2 ||
    a.y + a.height / 2 + padding < b.y - b.height / 2 ||
    b.y + b.height / 2 + padding < a.y - a.height / 2
  );
}

function normalizedName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

function capForWidth(width: number): number {
  if (width > 2400) return 34;
  if (width > 1500) return 48;
  if (width > 850) return 66;
  return 88;
}

function tierCap(tier: MapLabel["tier"], width: number): number {
  if (tier === "major-road") return width > 2400 ? 9 : width > 1500 ? 13 : 18;
  if (tier === "minor-road") return width > 1000 ? 9 : 15;
  if (tier === "area") return width > 2400 ? 11 : width > 1500 ? 14 : 18;
  if (tier === "water") return width > 1500 ? 4 : 7;
  if (tier === "building") return width > 850 ? 12 : 30;
  return 8;
}

function placeFeatureKind(family: string): PlaceFeatureKind {
  if (family === "building" || family === "area" || family === "road" || family === "path" || family === "water") return family;
  return "point";
}

/** Chooses a restrained, zoom-aware cartographic label set in screen space.
 * Names come from the same baked OSM features as the painted atlas; duplicate
 * road segments and multipart buildings are reduced to their best-placed
 * candidate, then approximate screen-space collision keeps the hierarchy
 * readable instead of exhaustive. */
export function collectMapLabels(
  model: WorldMapModel,
  view: MapView,
  viewHeight: number,
  viewport: { width: number; height: number },
  reservedBoxes: readonly MapLabelBox[] = [],
): MapLabel[] {
  const scale = Math.max(viewport.width, 1) / Math.max(view.w, 1);
  const centerX = view.x + view.w / 2;
  const centerY = view.y + viewHeight / 2;
  const candidates = new Map<string, LabelCandidate & { rank: number }>();

  const consider = (
    feature: MapFeature,
    family: string,
    tier: MapLabel["tier"],
    priority: number,
    fontSize: number,
    options: Partial<Pick<MapLabel, "weight" | "opacity" | "italic" | "uppercase" | "letterSpacing">> = {},
  ) => {
    const presentation = classifyPlacePresentation({
      feature: placeFeatureKind(family),
      name: feature.name,
      classification: feature.kind,
      landmark: Boolean(feature.landmarkId),
    });
    if (!presentation.userFacing || presentation.mapLabel === "suppressed") return;
    const labelText = presentation.displayName;
    if (view.w > 1200 && labelText.length > 38 && tier !== "area" && tier !== "major-road") return;
    const point = featureLabelPoint(feature);
    if (point.x < view.x - 90 || point.x > view.x + view.w + 90) return;
    if (point.y < view.y - 70 || point.y > view.y + viewHeight + 70) return;
    const sx = (point.x - view.x) * scale;
    const sy = (point.y - view.y) * scale;
    const longAdjustment = labelText.length > 24 ? 0.86 : 1;
    const adjustedFont = fontSize * longAdjustment;
    const widthPx = labelText.length * adjustedFont * (options.uppercase ? 0.62 : 0.56) + 10;
    const heightPx = adjustedFont + 7;
    const centerDistance = Math.hypot(point.x - centerX, point.y - centerY) / Math.max(view.w, 1);
    const size = feature.area ?? feature.length ?? 1;
    const effectivePriority = priority - (presentation.mapLabel === "contextual" ? 12 : 0);
    const rank = effectivePriority + Math.min(Math.log10(Math.max(size, 1)) * 2.2, 9) - centerDistance * 10;
    const key = `${family}:${normalizedName(labelText)}`;
    const candidate: LabelCandidate & { rank: number } = {
      key: `${feature.id}-label`,
      text: labelText,
      x: sx,
      y: sy,
      tier,
      fontSize: adjustedFont,
      weight: options.weight ?? 600,
      opacity: Math.min(options.opacity ?? 0.86, presentation.mapLabel === "contextual" ? 0.68 : 1),
      italic: options.italic ?? false,
      uppercase: options.uppercase ?? false,
      letterSpacing: options.letterSpacing ?? 0,
      priority: effectivePriority,
      widthPx,
      heightPx,
      rank,
    };
    const existing = candidates.get(key);
    if (!existing || candidate.rank > existing.rank) candidates.set(key, candidate);
  };

  for (const line of model.lines) {
    const bucket = lineBucket(line);
    if (bucket === "road-major" && view.w <= 3900) {
      consider(line, "road", "major-road", 56, 9.4, { weight: 700, uppercase: true, letterSpacing: 0.8, opacity: 0.82 });
    } else if (bucket === "road-minor" && view.w <= 1550) {
      consider(line, "road", "minor-road", 45, 8.4, { weight: 600, opacity: 0.78 });
    } else if (line.kind === "path" && view.w <= 720) {
      consider(line, "path", "path", 31, 8, { weight: 600, opacity: 0.74 });
    } else if (line.kind === "water" && view.w <= 2300) {
      consider(line, "water", "water", 57, 8.8, { weight: 650, italic: true, opacity: 0.82 });
    }
  }

  for (const area of model.areas) {
    const areaSize = area.area ?? Math.max((area.bbox.maxX - area.bbox.minX) * (area.bbox.maxY - area.bbox.minY), 1);
    const major = areaSize >= 10000;
    const mid = areaSize >= 2500;
    const maxWidth = area.kind === "parking" || area.kind === "construction" ? 760 : major ? 3900 : mid ? 1850 : 820;
    if (view.w > maxWidth) continue;
    let priority = major ? 66 : mid ? 50 : 34;
    if (area.kind === "water") priority += 9;
    else if (area.kind === "sports") priority += 5;
    else if (area.kind === "grass" || area.kind === "wood") priority += 3;
    else if (area.kind === "parking" || area.kind === "construction") priority -= 15;
    if (view.w < 1500) priority -= 16;
    if (view.w < 850) priority -= 8;
    consider(area, "area", "area", priority, major ? 10.2 : mid ? 9.3 : 8.6, {
      weight: major ? 700 : 650,
      italic: area.kind === "water" || area.kind === "grass" || area.kind === "wood",
      opacity: major ? 0.84 : 0.78,
    });
  }

  for (const building of model.buildings) {
    if (building.landmarkId) continue;
    const area = building.area ?? 1;
    const prominentKind = building.kind === "academic" || building.kind === "medical" || building.kind === "athletics" || building.kind === "religious";
    const prominent = prominentKind && area >= 1200;
    const maxWidth = prominent ? 1450 : building.kind === "service" || building.kind === "parking" ? 430 : 610;
    if (view.w > maxWidth) continue;
    consider(building, "building", "building", prominent ? 56 : 35, prominent ? 9.2 : 8.4, {
      weight: prominent ? 700 : 600,
      opacity: prominent ? 0.84 : 0.76,
    });
  }

  const accepted: LabelCandidate[] = [];
  const boxes: MapLabelBox[] = [...reservedBoxes];
  const sorted = [...candidates.values()].sort((a, b) => b.priority - a.priority || b.rank - a.rank);
  const cap = capForWidth(view.w);
  const tierCounts = new Map<MapLabel["tier"], number>();
  for (const candidate of sorted) {
    if (accepted.length >= cap) break;
    const acceptedInTier = tierCounts.get(candidate.tier) ?? 0;
    if (acceptedInTier >= tierCap(candidate.tier, view.w)) continue;
    if (candidate.x < -30 || candidate.x > viewport.width + 30 || candidate.y < -20 || candidate.y > viewport.height + 20) continue;
    const box = { x: candidate.x, y: candidate.y, width: candidate.widthPx, height: candidate.heightPx };
    if (boxes.some((existing) => overlaps(box, existing, 3))) continue;
    tierCounts.set(candidate.tier, acceptedInTier + 1);
    boxes.push(box);
    accepted.push(candidate);
  }
  return accepted.map((label) => ({
    key: label.key,
    text: label.text,
    x: label.x,
    y: label.y,
    tier: label.tier,
    fontSize: label.fontSize,
    weight: label.weight,
    opacity: label.opacity,
    italic: label.italic,
    uppercase: label.uppercase,
    letterSpacing: label.letterSpacing,
  }));
}
