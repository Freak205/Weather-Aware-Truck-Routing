import type { Place } from '../api/types.ts';

export const MAX_LOAD_LBS = 80_000;
export const FORECAST_DAYS = 16;

export interface FormValues {
  origin: Place | null;
  destination: Place | null;
  departure: string;
  load: string;
}

export type FormErrors = Partial<Record<keyof FormValues | 'interval', string>>;

export function parseLoad(text: string): number | null {
  const cleaned = text.replace(/[,\s]/g, '');
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
  return Number(cleaned);
}

export function validateForm(values: FormValues, now: Date): FormErrors {
  const errors: FormErrors = {};
  if (!values.origin) errors.origin = 'Choose an origin from the suggestions.';
  if (!values.destination) errors.destination = 'Choose a destination from the suggestions.';
  else if (values.origin && values.origin.lat === values.destination.lat && values.origin.lon === values.destination.lon) {
    errors.destination = 'Destination must differ from the origin.';
  }

  const departure = new Date(values.departure);
  if (!values.departure || Number.isNaN(departure.getTime())) {
    errors.departure = 'Enter a departure date and time.';
  } else if (departure.getTime() < now.getTime() - 3_600_000) {
    errors.departure = 'Departure cannot be more than 1 hour in the past.';
  } else if (departure.getTime() > now.getTime() + FORECAST_DAYS * 86_400_000) {
    errors.departure = `Departure must be within the ${FORECAST_DAYS}-day forecast.`;
  }

  const load = parseLoad(values.load);
  if (load === null) errors.load = 'Enter the load weight in pounds.';
  else if (load > MAX_LOAD_LBS) errors.load = 'Load must be 80,000 lb or less.';
  return errors;
}

/** Maps a server `field` such as "load_lbs" or "origin.lat" onto a form field. */
export function fieldFromServer(field: string | undefined): keyof FormErrors | null {
  const root = field?.split(/[.[]/)[0];
  switch (root) {
    case 'origin':
    case 'destination':
    case 'departure':
      return root;
    case 'load_lbs':
      return 'load';
    case 'interval_miles':
      return 'interval';
    default:
      return null;
  }
}
