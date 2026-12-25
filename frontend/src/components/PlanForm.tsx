import { useId, useState, type FormEvent } from 'react';
import type { ApiError } from '../api/client.ts';
import type { IntervalMiles, Place, PlanRequest } from '../api/types.ts';
import { nextFullHour, timeZoneLabel, toIsoWithOffset, toLocalInputValue } from '../lib/format.ts';
import { fieldFromServer, parseLoad, validateForm, type FormErrors } from '../lib/validation.ts';
import LocationInput from './LocationInput.tsx';

const INTERVALS: IntervalMiles[] = [10, 25, 50];

interface Props {
  loading: boolean;
  serverError: ApiError | null;
  onSubmit: (request: PlanRequest) => void;
}

export default function PlanForm({ loading, serverError, onSubmit }: Props) {
  const id = useId();
  const [origin, setOrigin] = useState<Place | null>(null);
  const [destination, setDestination] = useState<Place | null>(null);
  const [departure, setDeparture] = useState(() => toLocalInputValue(nextFullHour(new Date())));
  const [load, setLoad] = useState('40000');
  const [interval, setIntervalMiles] = useState<IntervalMiles>(25);
  const [attempted, setAttempted] = useState(false);

  // A server field error is stale once the user has edited the form.
  const [edited, setEdited] = useState(false);

  const values = { origin, destination, departure, load };
  const errors: FormErrors = attempted ? validateForm(values, new Date()) : {};
  const serverField = fieldFromServer(serverError?.field);
  if (serverError && serverField && !edited) errors[serverField] ??= serverError.message;

  const departureDate = new Date(departure);
  const zoneLabel = timeZoneLabel(Number.isNaN(departureDate.getTime()) ? new Date() : departureDate);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setAttempted(true);
    setEdited(false);
    if (Object.keys(validateForm(values, new Date())).length > 0) return;
    onSubmit({
      origin: origin!,
      destination: destination!,
      departure: toIsoWithOffset(departureDate),
      load_lbs: parseLoad(load)!,
      interval_miles: interval,
    });
  };

  return (
    <form className="panel form" onSubmit={submit} onChange={() => setEdited(true)} noValidate>
      <LocationInput label="Origin" placeholder="City or address" value={origin} error={errors.origin} onChange={setOrigin} />
      <LocationInput label="Destination" placeholder="City or address" value={destination} error={errors.destination} onChange={setDestination} />

      <div className="field">
        <label htmlFor={`${id}-departure`}>Departure</label>
        <input
          id={`${id}-departure`}
          type="datetime-local"
          value={departure}
          aria-invalid={errors.departure ? true : undefined}
          aria-describedby={`${id}-zone`}
          onChange={(event) => setDeparture(event.target.value)}
        />
        <p className="hint" id={`${id}-zone`}>Your local time: {zoneLabel}</p>
        {errors.departure && <p className="field-error" role="alert">{errors.departure}</p>}
      </div>

      <div className="row">
        <div className="field">
          <label htmlFor={`${id}-load`}>Load weight (lb)</label>
          <input
            id={`${id}-load`}
            inputMode="numeric"
            value={load}
            aria-invalid={errors.load ? true : undefined}
            onChange={(event) => setLoad(event.target.value)}
          />
          {errors.load && <p className="field-error" role="alert">{errors.load}</p>}
        </div>
        <fieldset className="field">
          <legend>Weather sample every</legend>
          <div className="segmented">
            {INTERVALS.map((miles) => (
              <label key={miles}>
                <input type="radio" name={`${id}-interval`} checked={interval === miles} onChange={() => setIntervalMiles(miles)} />
                <span>{miles} mi</span>
              </label>
            ))}
          </div>
          {errors.interval && <p className="field-error" role="alert">{errors.interval}</p>}
        </fieldset>
      </div>

      <button className="primary" type="submit" disabled={loading}>
        {loading && <span className="spinner" aria-hidden="true" />}
        {loading ? 'Planning routes…' : 'Plan routes'}
      </button>
      {serverError && !serverField && <p className="alert alert-error" role="alert">{serverError.message}</p>}
    </form>
  );
}
