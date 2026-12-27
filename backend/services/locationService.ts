export interface CoarseLocationInput {
  city?: string | null;
  area?: string | null;
  pincode?: string | null;
  rawText?: string | null;
}

export interface DistanceEstimate {
  distanceKm: number | null;
  proximityLabel: string;
  withinPreferredDistance: boolean | null;
  source: 'remote' | 'area_match' | 'city_match' | 'pincode_prefix' | 'city_coords' | 'unknown';
}

// Curated coarse city center coordinates (no external API or tracking required)
const CITY_COORDS: Record<string, [number, number]> = {
  hyderabad: [17.385, 78.4867],
  secunderabad: [17.4399, 78.4983],
  bengaluru: [12.9716, 77.5946],
  bangalore: [12.9716, 77.5946],
  chennai: [13.0827, 80.2707],
  mumbai: [19.076, 72.8777],
  pune: [18.5204, 73.8567],
  delhi: [28.6139, 77.209],
  'new delhi': [28.6139, 77.209],
  noida: [28.5355, 77.391],
  gurugram: [28.4595, 77.0266],
  gurgaon: [28.4595, 77.0266],
  kolkata: [22.5726, 88.3639],
  ahmedabad: [23.0225, 72.5714],
  jaipur: [26.9124, 75.7873],
  lucknow: [26.8467, 80.9462],
  visakhapatnam: [17.6868, 83.2185],
  vizag: [17.6868, 83.2185],
  vijayawada: [16.5062, 80.648],
  kochi: [9.9312, 76.2673],
  thiruvananthapuram: [8.5241, 76.9366],
  coimbatore: [11.0168, 76.9558],
  madurai: [9.9252, 78.1198],
  indore: [22.7196, 75.8577],
  bhopal: [23.2599, 77.4126],
  nagpur: [21.1458, 79.0882],
  surat: [21.1702, 72.8311],
  patna: [25.5941, 85.1376],
  bhubaneswar: [20.2961, 85.8245],
  chandigarh: [30.7333, 76.7794],
  guwahati: [26.1445, 91.7362],
  mysuru: [12.2958, 76.6394],
  mysore: [12.2958, 76.6394],
  warangal: [17.9689, 79.5941],
  tirupati: [13.6288, 79.4192],
  guntur: [16.3067, 80.4365],
};

function norm(val: unknown): string {
  return typeof val === 'string'
    ? val.trim().toLowerCase().replace(/\s+/g, ' ')
    : '';
}

function cleanPincode(val: unknown): string {
  const digits = String(val ?? '').replace(/\D/g, '');
  return digits.length === 6 ? digits : '';
}

function extractCityFromText(text: string): string {
  const normalized = norm(text);
  if (!normalized) return '';
  for (const city of Object.keys(CITY_COORDS)) {
    if (normalized.includes(city)) return city;
  }
  return '';
}

function extractPincodeFromText(text: string): string {
  const m = String(text || '').match(/\b([1-9]\d{5})\b/);
  return m ? m[1] : '';
}

function haversineKm(a: [number, number], b: [number, number]): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b[0] - a[0]);
  const dLon = toRad(b[1] - a[1]);
  const lat1 = toRad(a[0]);
  const lat2 = toRad(b[0]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))) * 10) / 10;
}

function resolveCoords(loc: CoarseLocationInput): [number, number] | null {
  const c = norm(loc.city);
  if (c && CITY_COORDS[c]) return CITY_COORDS[c];
  const fromRaw = extractCityFromText(loc.rawText || '');
  if (fromRaw && CITY_COORDS[fromRaw]) return CITY_COORDS[fromRaw];
  return null;
}

/**
 * Estimates approximate volunteer-to-event distance using ONLY coarse location
 * (city, area, 6-digit pincode). Never tracks live coordinates or exposes street addresses.
 */
export function estimateApproximateDistance(params: {
  student: CoarseLocationInput;
  event: CoarseLocationInput;
  isRemote?: boolean;
  maxTravelDistanceKm?: number | null;
}): DistanceEstimate {
  const {student, event, isRemote = false, maxTravelDistanceKm = null} = params;

  if (isRemote) {
    return {
      distanceKm: 0,
      proximityLabel: 'Remote / Online (no travel required)',
      withinPreferredDistance: true,
      source: 'remote',
    };
  }

  const sArea = norm(student.area);
  const eArea = norm(event.area);
  const sCity = norm(student.city) || extractCityFromText(student.rawText || '');
  const eCity = norm(event.city) || extractCityFromText(event.rawText || '');
  const sPin = cleanPincode(student.pincode) || extractPincodeFromText(student.rawText || '');
  const ePin = cleanPincode(event.pincode) || extractPincodeFromText(event.rawText || '');
  const eRaw = norm(event.rawText);

  const checkWithin = (km: number | null): boolean | null => {
    if (km === null || maxTravelDistanceKm === null || maxTravelDistanceKm === undefined) {
      return null;
    }
    return km <= maxTravelDistanceKm;
  };

  if (sPin && ePin) {
    if (sPin === ePin) {
      const km = 2;
      return {
        distanceKm: km,
        proximityLabel: 'Same postal zone (~2 km)',
        withinPreferredDistance: checkWithin(km),
        source: 'pincode_prefix',
      };
    }
    if (sPin.slice(0, 4) === ePin.slice(0, 4)) {
      const km = 6;
      return {
        distanceKm: km,
        proximityLabel: 'Nearby locality (~6 km)',
        withinPreferredDistance: checkWithin(km),
        source: 'pincode_prefix',
      };
    }
    if (sPin.slice(0, 3) === ePin.slice(0, 3)) {
      const km = 15;
      return {
        distanceKm: km,
        proximityLabel: 'Same district (~15 km)',
        withinPreferredDistance: checkWithin(km),
        source: 'pincode_prefix',
      };
    }
  }

  if (sArea && (eArea === sArea || (eRaw && eRaw.includes(sArea)))) {
    const km = 3;
    return {
      distanceKm: km,
      proximityLabel: 'Same neighborhood/area (~3 km)',
      withinPreferredDistance: checkWithin(km),
      source: 'area_match',
    };
  }

  if (sCity && eCity && sCity === eCity) {
    const km = 8;
    return {
      distanceKm: km,
      proximityLabel: `Same city (~8 km)`,
      withinPreferredDistance: checkWithin(km),
      source: 'city_match',
    };
  }

  const sCoords = resolveCoords(student);
  const eCoords = resolveCoords(event);
  if (sCoords && eCoords) {
    const km = haversineKm(sCoords, eCoords);
    return {
      distanceKm: km,
      proximityLabel: `Approx. ${km} km away`,
      withinPreferredDistance: checkWithin(km),
      source: 'city_coords',
    };
  }

  if (sPin && ePin) {
    if (sPin.slice(0, 2) === ePin.slice(0, 2)) {
      const km = 65;
      return {
        distanceKm: km,
        proximityLabel: 'Same region (~65 km)',
        withinPreferredDistance: checkWithin(km),
        source: 'pincode_prefix',
      };
    }
    if (sPin.slice(0, 1) === ePin.slice(0, 1)) {
      const km = 220;
      return {
        distanceKm: km,
        proximityLabel: 'Different region (~220 km)',
        withinPreferredDistance: checkWithin(km),
        source: 'pincode_prefix',
      };
    }
    const km = 500;
    return {
      distanceKm: km,
      proximityLabel: 'Long distance (~500+ km)',
      withinPreferredDistance: checkWithin(km),
      source: 'pincode_prefix',
    };
  }

  return {
    distanceKm: null,
    proximityLabel: 'Distance unavailable (no penalty applied)',
    withinPreferredDistance: null,
    source: 'unknown',
  };
}

/**
 * Normalizes a coarse distance estimate into a 0..1 score.
 * Missing location information intentionally returns a fair neutral 0.6 baseline.
 */
export function distanceEstimateToRatio(estimate: DistanceEstimate, maxTravelDistanceKm?: number | null): number {
  if (estimate.source === 'remote') return 1;
  if (estimate.distanceKm === null) return 0.6;
  const maxKm =
    typeof maxTravelDistanceKm === 'number' && maxTravelDistanceKm > 0
      ? maxTravelDistanceKm
      : 25;
  if (estimate.distanceKm <= Math.min(5, maxKm * 0.25)) return 1;
  if (estimate.distanceKm <= maxKm) {
    return Math.round((0.75 + 0.25 * (1 - estimate.distanceKm / maxKm)) * 100) / 100;
  }
  if (estimate.distanceKm <= maxKm * 2) return 0.45;
  if (estimate.distanceKm <= 100) return 0.25;
  return 0.1;
}
