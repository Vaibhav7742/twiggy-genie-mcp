export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((R * c).toFixed(2));
}

export function estimateTravelMinutes(distanceKm: number): number {
  // Average Indian urban scooter delivery speed (~17 km/h) plus pickup/dropoff buffer.
  return Math.max(5, Math.round(distanceKm * 3.5 + 4));
}

export function estimateEtaMinutes(
  prepMinutes: number,
  restLat: number,
  restLng: number,
  userLat: number,
  userLng: number
): { distanceKm: number; travelMinutes: number; etaMinutes: number } {
  const distanceKm = haversineKm(restLat, restLng, userLat, userLng);
  const travelMinutes = estimateTravelMinutes(distanceKm);
  return {
    distanceKm,
    travelMinutes,
    etaMinutes: prepMinutes + travelMinutes,
  };
}
