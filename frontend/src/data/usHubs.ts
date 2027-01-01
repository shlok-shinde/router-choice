import type { GeocodeSuggestion } from '../types/api';

// Bundled top-80 US freight hubs for instant 0ms autocomplete
export const US_FREIGHT_HUBS: GeocodeSuggestion[] = [
  { label: 'Denver, CO', lat: 39.7392, lon: -104.9903, state: 'CO', source: 'hub' },
  { label: 'Salt Lake City, UT', lat: 40.7608, lon: -111.891, state: 'UT', source: 'hub' },
  { label: 'Chicago, IL', lat: 41.8781, lon: -87.6298, state: 'IL', source: 'hub' },
  { label: 'Buffalo, NY', lat: 42.8864, lon: -78.8784, state: 'NY', source: 'hub' },
  { label: 'Atlanta, GA', lat: 33.749, lon: -84.388, state: 'GA', source: 'hub' },
  { label: 'Dallas, TX', lat: 32.7767, lon: -96.797, state: 'TX', source: 'hub' },
  { label: 'Los Angeles, CA', lat: 34.0522, lon: -118.2437, state: 'CA', source: 'hub' },
  { label: 'Long Beach, CA', lat: 33.7701, lon: -118.1937, state: 'CA', source: 'hub' },
  { label: 'Houston, TX', lat: 29.7604, lon: -95.3698, state: 'TX', source: 'hub' },
  { label: 'Phoenix, AZ', lat: 33.4484, lon: -112.074, state: 'AZ', source: 'hub' },
  { label: 'Philadelphia, PA', lat: 39.9526, lon: -75.1652, state: 'PA', source: 'hub' },
  { label: 'San Antonio, TX', lat: 29.4241, lon: -98.4936, state: 'TX', source: 'hub' },
  { label: 'San Diego, CA', lat: 32.7157, lon: -117.1611, state: 'CA', source: 'hub' },
  { label: 'Jacksonville, FL', lat: 30.3322, lon: -81.6557, state: 'FL', source: 'hub' },
  { label: 'Fort Worth, TX', lat: 32.7555, lon: -97.3308, state: 'TX', source: 'hub' },
  { label: 'Columbus, OH', lat: 39.9612, lon: -82.9988, state: 'OH', source: 'hub' },
  { label: 'Charlotte, NC', lat: 35.2271, lon: -80.8431, state: 'NC', source: 'hub' },
  { label: 'Indianapolis, IN', lat: 39.7684, lon: -86.1581, state: 'IN', source: 'hub' },
  { label: 'San Francisco, CA', lat: 37.7749, lon: -122.4194, state: 'CA', source: 'hub' },
  { label: 'Seattle, WA', lat: 47.6062, lon: -122.3321, state: 'WA', source: 'hub' },
  { label: 'Nashville, TN', lat: 36.1627, lon: -86.7816, state: 'TN', source: 'hub' },
  { label: 'Oklahoma City, OK', lat: 35.4676, lon: -97.5164, state: 'OK', source: 'hub' },
  { label: 'El Paso, TX', lat: 31.7619, lon: -106.485, state: 'TX', source: 'hub' },
  { label: 'Las Vegas, NV', lat: 36.1699, lon: -115.1398, state: 'NV', source: 'hub' },
  { label: 'Portland, OR', lat: 45.5152, lon: -122.6784, state: 'OR', source: 'hub' },
  { label: 'Detroit, MI', lat: 42.3314, lon: -83.0458, state: 'MI', source: 'hub' },
  { label: 'Memphis, TN', lat: 35.1495, lon: -90.049, state: 'TN', source: 'hub' },
  { label: 'Louisville, KY', lat: 38.2527, lon: -85.7585, state: 'KY', source: 'hub' },
  { label: 'Baltimore, MD', lat: 39.2904, lon: -76.6122, state: 'MD', source: 'hub' },
  { label: 'Milwaukee, WI', lat: 43.0389, lon: -87.9065, state: 'WI', source: 'hub' },
  { label: 'Albuquerque, NM', lat: 35.0844, lon: -106.6504, state: 'NM', source: 'hub' },
  { label: 'Tucson, AZ', lat: 32.2226, lon: -110.9747, state: 'AZ', source: 'hub' },
  { label: 'Fresno, CA', lat: 36.7378, lon: -119.7871, state: 'CA', source: 'hub' },
  { label: 'Sacramento, CA', lat: 38.5816, lon: -121.4944, state: 'CA', source: 'hub' },
  { label: 'Kansas City, MO', lat: 39.0997, lon: -94.5786, state: 'MO', source: 'hub' },
  { label: 'Omaha, NE', lat: 41.2565, lon: -95.9345, state: 'NE', source: 'hub' },
  { label: 'Miami, FL', lat: 25.7617, lon: -80.1918, state: 'FL', source: 'hub' },
  { label: 'Oakland, CA', lat: 37.8044, lon: -122.2712, state: 'CA', source: 'hub' },
  { label: 'Minneapolis, MN', lat: 44.9778, lon: -93.265, state: 'MN', source: 'hub' },
  { label: 'Tulsa, OK', lat: 36.154, lon: -95.9928, state: 'OK', source: 'hub' },
  { label: 'Wichita, KS', lat: 37.6872, lon: -97.3301, state: 'KS', source: 'hub' },
  { label: 'New Orleans, LA', lat: 29.9511, lon: -90.0715, state: 'LA', source: 'hub' },
  { label: 'Cleveland, OH', lat: 41.4993, lon: -81.6944, state: 'OH', source: 'hub' },
  { label: 'Tampa, FL', lat: 27.9506, lon: -82.4572, state: 'FL', source: 'hub' },
  { label: 'St. Louis, MO', lat: 38.627, lon: -90.1994, state: 'MO', source: 'hub' },
  { label: 'Pittsburgh, PA', lat: 40.4406, lon: -79.9959, state: 'PA', source: 'hub' },
  { label: 'Cincinnati, OH', lat: 39.1031, lon: -84.512, state: 'OH', source: 'hub' },
  { label: 'Newark, NJ', lat: 40.7357, lon: -74.1724, state: 'NJ', source: 'hub' },
  { label: 'New York, NY', lat: 40.7128, lon: -74.006, state: 'NY', source: 'hub' },
  { label: 'Orlando, FL', lat: 28.5383, lon: -81.3792, state: 'FL', source: 'hub' },
  { label: 'Savannah, GA', lat: 32.0809, lon: -81.0912, state: 'GA', source: 'hub' },
  { label: 'Laredo, TX', lat: 27.5036, lon: -99.5076, state: 'TX', source: 'hub' },
  { label: 'Des Moines, IA', lat: 41.5868, lon: -93.625, state: 'IA', source: 'hub' },
  { label: 'Boise, ID', lat: 43.615, lon: -116.2023, state: 'ID', source: 'hub' },
  { label: 'Spokane, WA', lat: 47.6588, lon: -117.426, state: 'WA', source: 'hub' },
  { label: 'Reno, NV', lat: 39.5296, lon: -119.8138, state: 'NV', source: 'hub' },
  { label: 'Cheyenne, WY', lat: 41.14, lon: -104.8202, state: 'WY', source: 'hub' },
  { label: 'Rock Springs, WY', lat: 41.5875, lon: -109.2029, state: 'WY', source: 'hub' },
  { label: 'Grand Junction, CO', lat: 39.0639, lon: -108.5506, state: 'CO', source: 'hub' },
  { label: 'Amarillo, TX', lat: 35.222, lon: -101.8313, state: 'TX', source: 'hub' },
  { label: 'Fargo, ND', lat: 46.8772, lon: -96.7898, state: 'ND', source: 'hub' },
  { label: 'Sioux Falls, SD', lat: 43.546, lon: -96.7313, state: 'SD', source: 'hub' },
  { label: 'Billings, MT', lat: 45.7833, lon: -108.5007, state: 'MT', source: 'hub' },
  { label: 'Bozeman, MT', lat: 45.677, lon: -111.0429, state: 'MT', source: 'hub' },
  { label: 'Toledo, OH', lat: 41.6528, lon: -83.5379, state: 'OH', source: 'hub' },
  { label: 'Erie, PA', lat: 42.1292, lon: -80.0851, state: 'PA', source: 'hub' },
  { label: 'Harrisburg, PA', lat: 40.2732, lon: -76.8867, state: 'PA', source: 'hub' },
  { label: 'Allentown, PA', lat: 40.6084, lon: -75.4902, state: 'PA', source: 'hub' },
  { label: 'Richmond, VA', lat: 37.5407, lon: -77.436, state: 'VA', source: 'hub' },
  { label: 'Norfolk, VA', lat: 36.8508, lon: -76.2859, state: 'VA', source: 'hub' },
  { label: 'Raleigh, NC', lat: 35.7796, lon: -78.6382, state: 'NC', source: 'hub' },
  { label: 'Greensboro, NC', lat: 36.0726, lon: -79.792, state: 'NC', source: 'hub' },
  { label: 'Charleston, SC', lat: 32.7765, lon: -79.9311, state: 'SC', source: 'hub' },
  { label: 'Birmingham, AL', lat: 33.5186, lon: -86.8104, state: 'AL', source: 'hub' },
  { label: 'Knoxville, TN', lat: 35.9606, lon: -83.9207, state: 'TN', source: 'hub' },
  { label: 'Chattanooga, TN', lat: 35.0456, lon: -85.3097, state: 'TN', source: 'hub' },
  { label: 'Little Rock, AR', lat: 34.7465, lon: -92.2896, state: 'AR', source: 'hub' },
  { label: 'Baton Rouge, LA', lat: 30.4515, lon: -91.1871, state: 'LA', source: 'hub' },
  { label: 'Shreveport, LA', lat: 32.5252, lon: -93.7502, state: 'LA', source: 'hub' },
  { label: 'Ontario, CA', lat: 34.0633, lon: -117.6509, state: 'CA', source: 'hub' },
  { label: 'Stockton, CA', lat: 37.9577, lon: -121.2908, state: 'CA', source: 'hub' },
  { label: 'Boston, MA', lat: 42.3601, lon: -71.0589, state: 'MA', source: 'hub' },
  { label: 'Albany, NY', lat: 42.6526, lon: -73.7562, state: 'NY', source: 'hub' },
  { label: 'Syracuse, NY', lat: 43.0481, lon: -76.1474, state: 'NY', source: 'hub' },
];

export function searchLocalHubs(query: string, limit = 6): GeocodeSuggestion[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const starts: GeocodeSuggestion[] = [];
  const contains: GeocodeSuggestion[] = [];
  for (const hub of US_FREIGHT_HUBS) {
    const label = hub.label.toLowerCase();
    if (label.startsWith(q)) {
      starts.push(hub);
    } else if (label.includes(q)) {
      contains.push(hub);
    }
  }
  return [...starts, ...contains].slice(0, limit);
}
