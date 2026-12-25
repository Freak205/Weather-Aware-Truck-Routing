import { useEffect, useRef, useState } from 'react';
import {
  LngLatBounds, Map as MapLibreMap, NavigationControl, Popup, ScaleControl, setWorkerUrl,
  type MapMouseEvent,
} from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import type { PlanResponse } from '../api/types.ts';
import { formatLayerValue } from '../lib/colorScale.ts';
import { sampleGrid } from '../lib/interpolate.ts';
import { checkpointPopup } from '../map/popup.ts';
import { addRouteLayers, CHECKPOINT_LAYERS, ROUTE_HIT_LAYER, setRouteData } from '../map/routeLayers.ts';
import { useHeatmapLayer, type HeatmapView } from '../map/useHeatmapLayer.ts';
import Legend from './Legend.tsx';

setWorkerUrl(workerUrl);

const STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';

export interface CheckpointFocus {
  routeId: string;
  index: number;
  /** Changes on every request so the same checkpoint can be re-opened. */
  nonce: number;
}

interface Props {
  plan: PlanResponse | null;
  selectedId: string | null;
  focus: CheckpointFocus | null;
  heatmap: HeatmapView;
  onSelect: (id: string) => void;
}

export default function MapView({ plan, selectedId, focus, heatmap, onSelect }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const readout = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [failure, setFailure] = useState('');
  const popup = useRef<Popup | null>(null);
  const grid = useHeatmapLayer(map, heatmap);

  // Latest props for event handlers that are registered only once.
  const latest = useRef({ plan, heatmap, grid, onSelect });
  latest.current = { plan, heatmap, grid, onSelect };

  const openPopup = (target: MapLibreMap, routeId: string, index: number) => {
    const route = latest.current.plan?.routes.find((r) => r.id === routeId);
    const cp = route?.checkpoints.find((c) => c.index === index);
    if (!route || !cp) return;
    popup.current?.remove();
    popup.current = new Popup({ maxWidth: '280px', offset: 12 })
      .setLngLat([cp.lon, cp.lat])
      .setDOMContent(checkpointPopup(route.name, cp))
      .addTo(target);
  };

  useEffect(() => {
    let instance: MapLibreMap;
    try {
      instance = new MapLibreMap({
        container: container.current!,
        style: STYLE_URL,
        center: [-96, 39],
        zoom: 3.2,
        attributionControl: { compact: true },
      });
    } catch {
      setFailure('This browser cannot display the map (WebGL is unavailable). Route details are still listed.');
      return;
    }
    instance.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    instance.addControl(new ScaleControl({ unit: 'imperial' }), 'bottom-right');

    let ready = false;
    instance.on('error', () => {
      if (!ready) setFailure('The base map could not be loaded. Check your connection and reload.');
    });

    instance.on('load', () => {
      ready = true;
      setFailure('');
      addRouteLayers(instance);
      setMap(instance);

      const pick = (event: MapMouseEvent) => {
        const { x, y } = event.point;
        const box: [[number, number], [number, number]] = [[x - 5, y - 5], [x + 5, y + 5]];
        const checkpoint = instance.queryRenderedFeatures(box, { layers: CHECKPOINT_LAYERS })[0];
        if (checkpoint) return { checkpoint: checkpoint.properties };
        const route = instance.queryRenderedFeatures(box, { layers: [ROUTE_HIT_LAYER] })[0];
        return route ? { route: route.properties } : null;
      };

      instance.on('click', (event) => {
        const hit = pick(event);
        if (hit?.checkpoint) {
          latest.current.onSelect(hit.checkpoint.routeId);
          openPopup(instance, hit.checkpoint.routeId, hit.checkpoint.index);
        } else if (hit?.route) {
          latest.current.onSelect(hit.route.id);
        }
      });

      let pending = 0;
      instance.on('mousemove', (event) => {
        if (pending) return;
        pending = requestAnimationFrame(() => {
          pending = 0;
          instance.getCanvas().style.cursor = pick(event) ? 'pointer' : '';
          const node = readout.current;
          if (!node) return;
          const { grid: current, heatmap: view } = latest.current;
          const frame = view.data?.frames[view.frameIndex];
          const value =
            current && frame && view.visible
              ? sampleGrid(current, frame[view.layer], event.lngLat.lng, event.lngLat.lat, view.layer === 'levels')
              : null;
          node.hidden = value === null;
          if (value !== null) node.textContent = formatLayerValue(view.layer, value);
        });
      });
    });

    return () => {
      setMap(null);
      instance.remove();
    };
  }, []);

  useEffect(() => {
    if (map) setRouteData(map, plan, selectedId);
  }, [map, plan, selectedId]);

  useEffect(() => {
    popup.current?.remove();
    if (!map || !plan) return;
    const bounds = new LngLatBounds();
    for (const route of plan.routes) for (const point of route.geometry) bounds.extend(point);
    if (!bounds.isEmpty()) {
      const padding = Math.min(60, map.getContainer().clientWidth / 10);
      map.fitBounds(bounds, { padding, duration: 700 });
    } else return;

    // The heatmap panel appears after this and shrinks the map: refit until the user moves it.
    const refit = () => map.fitBounds(bounds, { padding: Math.min(60, map.getContainer().clientWidth / 10), duration: 0 });
    const release = (event: { originalEvent?: unknown }) => {
      if (event.originalEvent) map.off('resize', refit);
    };
    map.on('resize', refit);
    map.on('movestart', release);
    return () => {
      map.off('resize', refit);
      map.off('movestart', release);
    };
  }, [map, plan]);

  useEffect(() => {
    if (!map || !focus) return;
    const cp = latest.current.plan?.routes.find((r) => r.id === focus.routeId)?.checkpoints[focus.index];
    if (!cp) return;
    map.easeTo({ center: [cp.lon, cp.lat], zoom: Math.max(map.getZoom(), 7), duration: 600 });
    openPopup(map, focus.routeId, focus.index);
    if (window.matchMedia('(max-width: 860px)').matches) {
      container.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [map, focus]);

  return (
    <div className="map-wrap">
      <div ref={container} className="map" role="region" aria-label="Route map" />
      <Legend />
      <div ref={readout} className="readout" hidden />
      {failure && <p className="alert alert-error map-failure" role="alert">{failure}</p>}
    </div>
  );
}
