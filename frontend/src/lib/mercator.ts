/** Web Mercator in "world units": the whole world is the square [0,1] x [0,1], y growing south. */
const EARTH_CIRCUMFERENCE_MILES = 24_901.46;

export const lonToX = (lon: number) => (lon + 180) / 360;

export function latToY(lat: number): number {
  const s = Math.sin((lat * Math.PI) / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
}

export const xToLon = (x: number) => x * 360 - 180;

export const yToLat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;

/** Length in world units of a ground distance at a latitude (Mercator stretches by 1/cos lat). */
export const milesToWorld = (miles: number, lat: number) =>
  miles / (EARTH_CIRCUMFERENCE_MILES * Math.cos((lat * Math.PI) / 180));
