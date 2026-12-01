export interface Interactable {
  id: string;
  label: string;
  x: number;
  z: number;
  y?: number;
  radius: number;
  enabled?: boolean;
}

export class InteractionRegistry {
  private readonly items: Interactable[] = [];

  get size(): number {
    return this.items.length;
  }

  add(item: Interactable): () => void {
    this.items.push(item);
    return () => this.remove(item.id);
  }

  remove(id: string): boolean {
    const index = this.items.findIndex((item) => item.id === id);
    if (index === -1) return false;
    this.items.splice(index, 1);
    return true;
  }

  clear(): void {
    this.items.length = 0;
  }

  nearest(x: number, z: number, maxRadius?: number): Interactable | null {
    let best: Interactable | null = null;
    let bestDistanceSq = maxRadius !== undefined ? maxRadius * maxRadius : Infinity;
    for (const item of this.items) {
      if (item.enabled === false) continue;
      const dx = item.x - x;
      const dz = item.z - z;
      const reach = maxRadius !== undefined ? maxRadius : item.radius;
      const distanceSq = dx * dx + dz * dz;
      if (distanceSq <= reach * reach && distanceSq < bestDistanceSq) {
        best = item;
        bestDistanceSq = distanceSq;
      }
    }
    return best;
  }
}

export function createInteractionRegistry(): InteractionRegistry {
  return new InteractionRegistry();
}
