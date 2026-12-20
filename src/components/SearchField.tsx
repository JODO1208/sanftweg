import { useEffect, useRef, useState } from 'react';
import { searchPlaces, type Place } from '../api/photon';
import type { LatLon } from '../core/types';

interface Props {
  value: string;
  placeholder: string;
  marker: 'start' | 'via' | 'end';
  near?: LatLon;
  onPick: (p: Place) => void;
  onClear?: () => void;
}

export function SearchField({ value, placeholder, marker, near, onPick, onClear }: Props) {
  const [text, setText] = useState(value);
  const [results, setResults] = useState<Place[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const editing = useRef(false);

  useEffect(() => {
    if (!editing.current) setText(value);
  }, [value]);

  useEffect(() => {
    if (!editing.current || text.trim().length < 3) {
      setResults([]);
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      setLoading(true);
      searchPlaces(text, near, ctrl.signal)
        .then((r) => {
          setResults(r);
          setActive(0);
          setOpen(true);
        })
        .catch(() => undefined)
        .finally(() => setLoading(false));
    }, 300);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const pick = (p: Place) => {
    editing.current = false;
    setText(p.subtitle ? `${p.title}, ${p.subtitle.split(', ')[0]}` : p.title);
    setOpen(false);
    onPick(p);
  };

  return (
    <div className="search">
      <span className={`wp-dot wp-${marker}`} aria-hidden />
      <input
        value={text}
        placeholder={placeholder}
        aria-label={placeholder}
        onFocus={(e) => {
          e.target.select();
          if (results.length) setOpen(true);
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => {
          editing.current = true;
          setText(e.target.value);
        }}
        onKeyDown={(e) => {
          if (!open || results.length === 0) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.min(results.length - 1, a + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            pick(results[active]);
          } else if (e.key === 'Escape') setOpen(false);
        }}
      />
      {loading && <span className="spinner small" aria-label="Suche läuft" />}
      {onClear && text && !loading && (
        <button className="icon-btn" title="Entfernen" onClick={onClear} aria-label="Punkt entfernen">
          ×
        </button>
      )}
      {open && results.length > 0 && (
        <ul className="suggestions" role="listbox">
          {results.map((r, i) => (
            <li
              key={`${r.pos.lat},${r.pos.lon},${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'active' : ''}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(r);
              }}
            >
              <strong>{r.title}</strong>
              <span>{r.subtitle}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
