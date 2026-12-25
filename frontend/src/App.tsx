import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, fetchHeatmap, isAbort, planRoutes } from './api/client.ts';
import type { HeatmapResponse, PlanRequest, PlanResponse } from './api/types.ts';
import CheckpointTable from './components/CheckpointTable.tsx';
import HeatmapControls from './components/HeatmapControls.tsx';
import MapView, { type CheckpointFocus } from './components/MapView.tsx';
import PlanForm from './components/PlanForm.tsx';
import RouteCard from './components/RouteCard.tsx';
import type { HeatLayer } from './lib/colorScale.ts';

const asApiError = (error: unknown) =>
  error instanceof ApiError ? error : new ApiError('Something went wrong. Please try again.', 'unknown');

export default function App() {
  const [plan, setPlan] = useState<PlanResponse | null>(null);
  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState<ApiError | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focus, setFocus] = useState<CheckpointFocus | null>(null);

  const [heat, setHeat] = useState<HeatmapResponse | null>(null);
  const [heatError, setHeatError] = useState<string>();
  const [heatAttempt, setHeatAttempt] = useState(0);
  const [frameIndex, setFrameIndex] = useState(0);
  const [layer, setLayer] = useState<HeatLayer>('levels');
  const [visible, setVisible] = useState(true);

  const planController = useRef<AbortController | null>(null);

  const submit = useCallback(async (request: PlanRequest) => {
    planController.current?.abort();
    const controller = new AbortController();
    planController.current = controller;
    setPlanning(true);
    setPlanError(null);
    setPlan(null);
    setHeat(null);
    setFocus(null);
    try {
      const result = await planRoutes(request, controller.signal);
      setPlan(result);
      setSelectedId(result.recommended_route_id || result.routes[0]?.id || null);
    } catch (error) {
      if (isAbort(error)) return;
      setPlanError(asApiError(error));
    }
    if (planController.current === controller) setPlanning(false);
  }, []);

  // Routes render first; the corridor weather is requested afterwards.
  const routeLines = useMemo(() => plan?.routes.map((r) => r.geometry) ?? [], [plan]);
  useEffect(() => {
    setHeat(null);
    setHeatError(undefined);
    setFrameIndex(0);
    if (!plan || !plan.routes.length) return;
    const controller = new AbortController();
    fetchHeatmap({ departure: plan.departure, load_lbs: plan.load_lbs, routes: routeLines }, controller.signal).then(
      setHeat,
      (error: unknown) => {
        if (!isAbort(error)) setHeatError(asApiError(error).message);
      },
    );
    return () => controller.abort();
  }, [plan, routeLines, heatAttempt]);

  const selected = plan?.routes.find((r) => r.id === selectedId) ?? null;
  const ranked = useMemo(() => [...(plan?.routes ?? [])].sort((a, b) => a.rank - b.rank), [plan]);
  const allNoTravel = ranked.length > 0 && ranked.every((r) => r.summary.no_travel);
  const focusCheckpoint = useCallback(
    (index: number) => {
      if (selectedId) setFocus((f) => ({ routeId: selectedId, index, nonce: (f?.nonce ?? 0) + 1 }));
    },
    [selectedId],
  );

  return (
    <div className="app">
      <div className="sidebar">
        <header className="app-header">
          <h1>Weather-Aware Truck Routing</h1>
          <p>Compare routes by the weather you will actually meet at each mile.</p>
        </header>
        <PlanForm loading={planning} serverError={planError} onSubmit={submit} />

        <div className="results" aria-live="polite" aria-busy={planning}>
          {planning && (
            <div className="panel loading">
              <p>Finding routes and checking the forecast at each checkpoint. Long trips can take a while.</p>
              <div className="skeleton" /><div className="skeleton" /><div className="skeleton" />
            </div>
          )}
          {plan && (
            <>
              {allNoTravel && (
                <p className="alert alert-danger" role="alert">
                  <strong>Travel is not advised.</strong> Every route has No Travel conditions at this departure time.
                </p>
              )}
              {plan.warnings.map((warning) => (
                <p key={warning} className="alert alert-warn">{warning}</p>
              ))}
              {ranked.map((route) => (
                <RouteCard
                  key={route.id}
                  route={route}
                  selected={route.id === selectedId}
                  reason={route.id === plan.recommended_route_id ? plan.recommendation_reason : undefined}
                  onSelect={setSelectedId}
                />
              ))}
              {selected && <CheckpointTable route={selected} onFocus={focusCheckpoint} />}
            </>
          )}
        </div>
      </div>

      <main className="map-column">
        <MapView
          plan={plan}
          selectedId={selectedId}
          focus={focus}
          onSelect={setSelectedId}
          heatmap={{ data: heat, routes: routeLines, frameIndex, layer, visible }}
        />
        {plan && plan.routes.length > 0 && (
          <HeatmapControls
            status={heatError ? 'error' : heat ? 'ready' : 'loading'}
            error={heatError}
            warnings={heat?.warnings ?? []}
            frames={heat?.frames ?? []}
            frameIndex={frameIndex}
            layer={layer}
            visible={visible}
            onFrame={setFrameIndex}
            onLayer={setLayer}
            onVisible={setVisible}
            onRetry={() => setHeatAttempt((n) => n + 1)}
          />
        )}
      </main>
    </div>
  );
}
