import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { geocode, isAbort } from '../api/client.ts';
import type { Place } from '../api/types.ts';

const DEBOUNCE_MS = 300;
const MIN_CHARS = 3;

interface Props {
  label: string;
  placeholder: string;
  value: Place | null;
  error?: string;
  onChange: (place: Place | null) => void;
}

/** ARIA 1.2 combobox with debounced, cancellable geocoding. */
export default function LocationInput({ label, placeholder, value, error, onChange }: Props) {
  const id = useId();
  const [text, setText] = useState(value?.label ?? '');
  const [options, setOptions] = useState<Place[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [status, setStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const listRef = useRef<HTMLUListElement>(null);
  const query = text.trim();
  const searching = !value && query.length >= MIN_CHARS;

  useEffect(() => {
    setOptions([]);
    setActive(-1);
    if (!searching) {
      setStatus('idle');
      return;
    }
    setStatus('loading');
    const controller = new AbortController();
    const timer = setTimeout(() => {
      geocode(query, controller.signal).then(
        (results) => {
          setOptions(results);
          setActive(results.length ? 0 : -1);
          setStatus('done');
        },
        (reason: unknown) => {
          if (isAbort(reason)) return;
          setMessage(reason instanceof Error ? reason.message : 'Search failed.');
          setStatus('error');
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, searching]);

  useEffect(() => {
    listRef.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const choose = (place: Place) => {
    setText(place.label);
    setOpen(false);
    onChange(place);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      if (!options.length) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) => (current + step + options.length) % options.length);
    } else if (event.key === 'Enter' && open && options[active]) {
      event.preventDefault();
      choose(options[active]);
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  };

  const expanded = open && searching && status !== 'idle';

  return (
    <div className="field combobox">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        role="combobox"
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        value={text}
        aria-expanded={expanded}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={expanded && active >= 0 ? `${id}-${active}` : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => {
          setText(event.target.value);
          setOpen(true);
          if (value) onChange(null);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />
      <div className="popover" hidden={!expanded}>
        <ul id={`${id}-list`} role="listbox" aria-label={`${label} suggestions`} ref={listRef}>
          {options.map((place, i) => (
            <li
              key={`${place.label}-${place.lat}-${place.lon}`}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              // mousedown (not click) so the input does not blur and close the list first
              onMouseDown={(event) => {
                event.preventDefault();
                choose(place);
              }}
              onMouseEnter={() => setActive(i)}
            >
              {place.label}
            </li>
          ))}
        </ul>
        <div className="popover-status" role="status">
          {status === 'loading' && 'Searching…'}
          {status === 'done' && options.length === 0 && 'No matching places.'}
          {status === 'error' && message}
        </div>
      </div>
      {error && <p className="field-error" id={`${id}-error`}>{error}</p>}
    </div>
  );
}
