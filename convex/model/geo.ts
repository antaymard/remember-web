export interface Point {
  latitude: number;
  longitude: number;
}

export function pointOf(
  location: { latitude?: number; longitude?: number } | undefined,
): Point | undefined {
  if (location?.latitude === undefined || location.longitude === undefined)
    return undefined;
  return { latitude: location.latitude, longitude: location.longitude };
}

export function distanceKm(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLng = (b.longitude - a.longitude) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.latitude * rad) *
      Math.cos(b.latitude * rad) *
      Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}
