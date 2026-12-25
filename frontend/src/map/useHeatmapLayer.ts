/** Draws the interpolated corridor raster into a canvas shown as a MapLibre canvas source. */
import { useEffect, useMemo, useRef } from 'react';
import type { CanvasSource, Map as MapLibreMap } from 'maplibre-gl';
import type { HeatmapResponse, LonLat } from '../api/types.ts';
import { colorFor, type HeatLayer } from '../lib/colorScale.ts';
import { buildGrid, paintFrame, type Grid } from '../lib/interpolate.ts';

const ID = 'weather-heat';
export const CORRIDOR_RADIUS_MILES = 20;

export interface HeatmapView {
  data: HeatmapResponse | null;
  routes: LonLat[][];
  frameIndex: number;
  layer: HeatLayer;
  visible: boolean;
}

/** Frames for one grid + layer, painted on demand and otherwise ahead of time when idle. */
function createFrameCache(grid: Grid, data: HeatmapResponse, layer: HeatLayer) {
  const color = colorFor(layer);
  const frames: (ImageData | undefined)[] = [];
  return (index: number): ImageData => {
    let image = frames[index];
    if (!image) {
      image = new ImageData(grid.width, grid.height);
      paintFrame(grid, data.frames[index][layer], color, image.data, layer === 'levels');
      frames[index] = image;
    }
    return image;
  };
}

const whenIdle: (task: () => void) => number =
  typeof requestIdleCallback === 'function' ? (task) => requestIdleCallback(task) : (task) => window.setTimeout(task, 30);
const cancelIdle: (handle: number) => void =
  typeof cancelIdleCallback === 'function' ? (handle) => cancelIdleCallback(handle) : (handle) => clearTimeout(handle);

export function useHeatmapLayer(map: MapLibreMap | null, view: HeatmapView): Grid | null {
  const { data, routes, frameIndex, layer, visible } = view;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const grid = useMemo(
    () => (data && data.frames.length ? buildGrid(data.points, routes, { radiusMiles: CORRIDOR_RADIUS_MILES }) : null),
    [data, routes],
  );
  const frameAt = useMemo(() => (grid && data ? createFrameCache(grid, data, layer) : null), [grid, data, layer]);

  // One canvas and source per grid.
  useEffect(() => {
    if (!map || !grid) return;
    const canvas = document.createElement('canvas');
    canvas.width = grid.width;
    canvas.height = grid.height;
    canvasRef.current = canvas;
    map.addSource(ID, { type: 'canvas', canvas, coordinates: grid.coordinates, animate: false });
    const firstLabel = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
    map.addLayer(
      { id: ID, type: 'raster', source: ID, paint: { 'raster-opacity': 0.72, 'raster-fade-duration': 0 } },
      firstLabel,
    );
    return () => {
      canvasRef.current = null;
      // The map may already have been removed when the whole view unmounts.
      if (map.style) {
        if (map.getLayer(ID)) map.removeLayer(ID);
        if (map.getSource(ID)) map.removeSource(ID);
      }
    };
  }, [map, grid]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!map || !canvas || !frameAt || !data) return;
    const index = Math.min(frameIndex, data.frames.length - 1);
    const upload = () => {
      const source = map.getSource<CanvasSource>(ID);
      source?.play?.();
      source?.pause?.();
    };
    canvas.getContext('2d')?.putImageData(frameAt(index), 0, 0);
    upload();
    // A canvas source only re-reads the canvas while on screen; refresh after the view moves.
    map.on('moveend', upload);
    map.once('idle', upload);
    return () => {
      map.off('moveend', upload);
      map.off('idle', upload);
    };
  }, [map, frameAt, frameIndex, data]);

  // Precompute the remaining hours of the current layer so dragging never waits.
  useEffect(() => {
    if (!frameAt || !data) return;
    let next = 0;
    let handle = whenIdle(function step() {
      if (next >= data.frames.length) return;
      frameAt(next++);
      handle = whenIdle(step);
    });
    return () => cancelIdle(handle);
  }, [frameAt, data]);

  useEffect(() => {
    if (map && grid && map.getLayer(ID)) map.setLayoutProperty(ID, 'visibility', visible ? 'visible' : 'none');
  }, [map, grid, visible]);

  return grid;
}
