import type { PresetCorridor } from '../types/api';

export const PRESET_CORRIDORS: PresetCorridor[] = [
  {
    id: 'den-slc',
    shortLabel: 'DEN → SLC',
    title: 'Denver → Salt Lake City',
    subtitle: 'I-80 W crosswinds vs I-70 W / US-6 mountain pass',
    highlight: 'Hero · Load-Weight Flip',
    origin: { label: 'Denver, CO', lat: 39.7392, lon: -104.9903 },
    destination: { label: 'Salt Lake City, UT', lat: 40.7608, lon: -111.891 },
    defaultLoadLb: 35000,
  },
  {
    id: 'chi-buf',
    shortLabel: 'CHI → BUF',
    title: 'Chicago → Buffalo',
    subtitle: 'I-90 Lake Erie snow-squall band vs I-80 bypass',
    highlight: 'Snow Squall',
    origin: { label: 'Chicago, IL', lat: 41.8781, lon: -87.6298 },
    destination: { label: 'Buffalo, NY', lat: 42.8864, lon: -78.8784 },
    defaultLoadLb: 35000,
  },
  {
    id: 'atl-chi',
    shortLabel: 'ATL → CHI',
    title: 'Atlanta → Chicago',
    subtitle: 'I-75 / I-65 vs I-24 / I-57 rain & HOS corridor',
    highlight: 'Rain · HOS >11h',
    origin: { label: 'Atlanta, GA', lat: 33.749, lon: -84.388 },
    destination: { label: 'Chicago, IL', lat: 41.8781, lon: -87.6298 },
    defaultLoadLb: 35000,
  },
  {
    id: 'dal-den',
    shortLabel: 'DAL → DEN',
    title: 'Dallas → Denver',
    subtitle: 'Crosses CT → MT timezone boundary (+1d ETA)',
    highlight: 'Multi-TZ · High Plains',
    origin: { label: 'Dallas, TX', lat: 32.7767, lon: -96.797 },
    destination: { label: 'Denver, CO', lat: 39.7392, lon: -104.9903 },
    defaultLoadLb: 45000,
  },
];
