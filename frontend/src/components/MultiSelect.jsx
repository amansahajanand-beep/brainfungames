import { useEffect, useMemo, useRef, useState } from 'react';

// Searchable dropdown with checkboxes. `options` is a list of strings, `value` the chosen strings.
// Typing a value that is not in the list offers to add it (the list only holds recent values).
export default function MultiSelect({ options, value, onChange, placeholder = 'Select values', loading = false }) {
  const [open, setOpen] = useState(false), [query, setQuery] = useState('');
  const box = useRef(null), searchRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc);
    setTimeout(() => searchRef.current && searchRef.current.focus(), 0);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);

  const chosen = useMemo(() => new Set(value), [value]);
  const shown = useMemo(() => { const s = query.trim().toLowerCase(); return (s ? options.filter((o) => o.toLowerCase().includes(s)) : options).slice(0, 400); }, [options, query]);
  const typed = query.trim(), canAdd = typed && !options.some((o) => o.toLowerCase() === typed.toLowerCase()) && !chosen.has(typed);
  const toggle = (v) => onChange(chosen.has(v) ? value.filter((x) => x !== v) : [...value, v]);
  const allShown = shown.length > 0 && shown.every((v) => chosen.has(v));
  const pickShown = () => onChange(allShown ? value.filter((v) => !shown.includes(v)) : [...value, ...shown.filter((v) => !chosen.has(v))]);
  const summary = !value.length ? placeholder : value.length <= 2 ? value.join(', ') : `${value.length} selected`;

  return (
    <div className="ms" ref={box}>
      <button type="button" className={'ms-btn' + (open ? ' open' : '') + (value.length ? '' : ' empty')} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="ms-sum">{summary}</span>
        {value.length > 0 && <span className="ms-count">{value.length}</span>}
        <span className="ms-caret" aria-hidden>▾</span>
      </button>
      {open && (
        <div className="ms-pop" role="listbox" aria-multiselectable="true">
          <input ref={searchRef} className="ms-search" placeholder="Search or type a value…" value={query} onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (canAdd) { onChange([...value, typed]); setQuery(''); } else if (shown.length === 1) toggle(shown[0]); } }} />
          <div className="ms-tools">
            <button type="button" onClick={pickShown} disabled={!shown.length}>{allShown ? 'Unselect' : 'Select all'}{query ? ' shown' : ''}</button>
            <button type="button" onClick={() => onChange([])} disabled={!value.length}>Clear</button>
            <span className="ms-n">{value.length} selected</span>
          </div>
          <div className="ms-list">
            {canAdd && <button type="button" className="ms-opt add" onClick={() => { onChange([...value, typed]); setQuery(''); }}>+ Add “{typed}”</button>}
            {shown.map((o) => (
              <label key={o} className={'ms-opt' + (chosen.has(o) ? ' on' : '')} role="option" aria-selected={chosen.has(o)}>
                <input type="checkbox" checked={chosen.has(o)} onChange={() => toggle(o)} /><span>{o}</span>
              </label>
            ))}
            {!shown.length && !canAdd && <div className="ms-empty">{loading ? 'Loading values…' : options.length ? 'No match' : 'No values found for this period'}</div>}
          </div>
        </div>
      )}
    </div>
  );
}
