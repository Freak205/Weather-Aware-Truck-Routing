/** Sources and layers for routes, checkpoints and endpoints. Added once; updated with setData. */
import type { ExpressionSpecification, GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import type { Feature, FeatureCollection, LineString, Point } from 'geojson';
import type { PlanResponse } from '../api/types.ts';
import { LEVELS } from '../lib/risk.ts';

export const CHECKPOINT_LAYERS = ['cp-selected', 'cp-other'];
export const ROUTE_HIT_LAYER = 'route-hit';

const FONT = ['Noto Sans Bold'];
const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };

const levelColor: ExpressionSpecification = [
  'match', ['get', 'level'],
  1, LEVELS[1].color, 2, LEVELS[2].color, 3, LEVELS[3].color, 4, LEVELS[4].color,
  LEVELS[0].color,
];

export function addRouteLayers(map: MapLibreMap): void {
  for (const id of ['routes', 'checkpoints', 'endpoints']) map.addSource(id, { type: 'geojson', data: empty });

  const round = { 'line-cap': 'round', 'line-join': 'round' } as const;
  const isSelected: ExpressionSpecification = ['==', ['get', 'selected'], true];

  map.addLayer({
    id: 'route-recommended', type: 'line', source: 'routes', layout: round,
    filter: ['==', ['get', 'recommended'], true],
    paint: { 'line-color': '#f5b700', 'line-width': 13, 'line-opacity': 0.9 },
  });
  map.addLayer({
    id: 'route-casing', type: 'line', source: 'routes', layout: { ...round, 'line-sort-key': ['case', isSelected, 1, 0] },
    paint: { 'line-color': '#ffffff', 'line-width': ['case', isSelected, 9, 6] },
  });
  map.addLayer({
    id: 'route-line', type: 'line', source: 'routes', layout: { ...round, 'line-sort-key': ['case', isSelected, 1, 0] },
    paint: {
      'line-color': ['case', isSelected, '#1d4ed8', '#6b7788'],
      'line-width': ['case', isSelected, 5.5, 3.5],
    },
  });
  map.addLayer({
    id: ROUTE_HIT_LAYER, type: 'line', source: 'routes', layout: round,
    paint: { 'line-color': '#000', 'line-width': 18, 'line-opacity': 0 },
  });
  map.addLayer({
    id: 'route-label', type: 'symbol', source: 'routes',
    layout: {
      'symbol-placement': 'line', 'symbol-spacing': 320, 'text-field': ['get', 'label'],
      'text-font': FONT, 'text-size': 12, 'text-offset': [0, -1.3],
    },
    paint: { 'text-color': '#14213d', 'text-halo-color': '#ffffff', 'text-halo-width': 2 },
  });
  map.addLayer({
    id: 'cp-other', type: 'circle', source: 'checkpoints', filter: ['!', isSelected],
    layout: { 'circle-sort-key': ['get', 'level'] },
    paint: {
      'circle-color': levelColor, 'circle-opacity': 0.85,
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 1.8, 8, 4],
      'circle-stroke-width': 1, 'circle-stroke-color': '#ffffff',
    },
  });
  map.addLayer({
    id: 'cp-selected', type: 'circle', source: 'checkpoints', filter: isSelected,
    layout: { 'circle-sort-key': ['get', 'level'] },
    paint: {
      'circle-color': levelColor,
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 4, 6, 7.5, 9, 10],
      'circle-stroke-width': 1.5, 'circle-stroke-color': '#ffffff',
    },
  });
  // Level number inside the marker so risk never depends on colour alone.
  map.addLayer({
    id: 'cp-number', type: 'symbol', source: 'checkpoints', filter: isSelected, minzoom: 4.5,
    layout: {
      'text-field': ['to-string', ['get', 'level']], 'text-font': FONT, 'text-size': 10,
      'symbol-sort-key': ['-', 4, ['get', 'level']], 'text-padding': 0,
    },
    paint: { 'text-color': ['match', ['get', 'level'], [1, 2], '#1b1b1b', '#ffffff'] },
  });
  map.addLayer({
    id: 'endpoint-circle', type: 'circle', source: 'endpoints',
    paint: { 'circle-radius': 11, 'circle-color': '#14213d', 'circle-stroke-width': 3, 'circle-stroke-color': '#ffffff' },
  });
  map.addLayer({
    id: 'endpoint-letter', type: 'symbol', source: 'endpoints',
    layout: { 'text-field': ['get', 'letter'], 'text-font': FONT, 'text-size': 12, 'text-allow-overlap': true, 'text-ignore-placement': true },
    paint: { 'text-color': '#ffffff' },
  });
}

export function setRouteData(map: MapLibreMap, plan: PlanResponse | null, selectedId: string | null): void {
  const routes: Feature<LineString>[] = [];
  const checkpoints: Feature<Point>[] = [];
  const endpoints: Feature<Point>[] = [];

  for (const route of plan?.routes ?? []) {
    const selected = route.id === selectedId;
    routes.push({
      type: 'Feature',
      properties: {
        id: route.id,
        selected,
        recommended: route.recommended,
        label: route.recommended ? `★ ${route.name} (recommended)` : route.name,
      },
      geometry: { type: 'LineString', coordinates: route.geometry },
    });
    for (const cp of route.checkpoints) {
      checkpoints.push({
        type: 'Feature',
        properties: { routeId: route.id, index: cp.index, level: cp.level, selected },
        geometry: { type: 'Point', coordinates: [cp.lon, cp.lat] },
      });
    }
  }

  const line = plan?.routes[0]?.geometry;
  if (line?.length) {
    for (const [letter, coordinates] of [['A', line[0]], ['B', line[line.length - 1]]] as const) {
      endpoints.push({ type: 'Feature', properties: { letter }, geometry: { type: 'Point', coordinates } });
    }
  }

  const set = (id: string, features: Feature[]) =>
    void map.getSource<GeoJSONSource>(id)?.setData({ type: 'FeatureCollection', features });
  set('routes', routes);
  set('checkpoints', checkpoints);
  set('endpoints', endpoints);
}
