'use client';
import { useMemo, useState } from 'react';
import { useFormStatus } from 'react-dom';

type Row = { id: number; code: string; name: string; job: string };
type Text = Record<string, string>;

// Arabic search that forgives the usual spelling differences (أ/إ/آ, ة/ه, ى/ي, tashkeel, Arabic digits)
const fold = (s: string) => s.toLowerCase()
  .replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
  .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

function Send({ label, busy }: { label: string; busy: string }) {
  const { pending } = useFormStatus();
  return <button className="btn btn-primary btn-lg send-btn" disabled={pending}>{pending ? busy : label}</button>;
}

// Every worker stays in the page (hidden, never removed), so the form always sends all of them.
export default function Sheet({ rows, tx, action, hidden }: { rows: Row[]; tx: Text; action: any; hidden: { site: number; date: string } }) {
  const [absent, setAbsent] = useState<Set<number>>(new Set());
  const [ot, setOt] = useState<Record<number, string>>({});
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'absent' | 'ot'>('all');
  const [confirming, setConfirming] = useState(false);

  const otCount = rows.filter((r) => !absent.has(r.id) && Number(ot[r.id] || 0) > 0).length;
  const total = rows.length, gone = absent.size, here = total - gone;
  const q = fold(query.trim());
  const shown = useMemo(() => new Set(rows.filter((r) => {
    if (q && !(fold(r.name).includes(q) || fold(r.code).includes(q))) return false;
    if (filter === 'absent') return absent.has(r.id);
    if (filter === 'ot') return !absent.has(r.id) && Number(ot[r.id] || 0) > 0;
    return true;
  }).map((r) => r.id)), [rows, q, filter, absent, ot]);

  const flip = (id: number) => setAbsent((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const edit = <T,>(fn: () => T) => { setConfirming(false); return fn(); };

  return (
    <form action={action} className="sheet">
      <input type="hidden" name="site" value={hidden.site} /><input type="hidden" name="date" value={hidden.date} />

      <div className="sheet-top">
        <input className="form-control form-control-lg" type="search" value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder={tx.search} aria-label={tx.search} enterKeyHint="search" autoComplete="off" />
        <div className="chips" role="group" aria-label={tx.filters}>
          <button type="button" className={'chip' + (filter === 'all' ? ' on' : '')} onClick={() => setFilter('all')}>{tx.all} <b className="num">{total}</b></button>
          <button type="button" className={'chip' + (filter === 'absent' ? ' on' : '')} onClick={() => setFilter('absent')}>{tx.absent} <b className="num">{gone}</b></button>
          <button type="button" className={'chip' + (filter === 'ot' ? ' on' : '')} onClick={() => setFilter('ot')}>{tx.overtime} <b className="num">{otCount}</b></button>
        </div>
        <div className="hint">{tx.hint}</div>
      </div>

      <ul className="workers">
        {rows.map((r) => {
          const off = absent.has(r.id);
          return (
            <li key={r.id} hidden={!shown.has(r.id)} className={off ? 'is-absent' : ''} onClick={() => edit(() => flip(r.id))}>
              <input type="hidden" name="emp" value={r.id} />
              <input className="visually-hidden" type="checkbox" name={'absent_' + r.id} checked={off} onChange={() => {}}
                aria-label={tx.absent + ' ' + r.name} />
              <span className="who"><bdi className="nm">{r.name}</bdi><span className="sub"><span className="ltr">{r.code}</span> · {r.job}</span></span>
              <span className="state" aria-hidden>{off ? '✕ ' + tx.absent : '✓ ' + tx.presentWord}</span>
              <input className="form-control ot" type="number" inputMode="decimal" name={'ot_' + r.id} min="0" max="6" step="0.5" placeholder="0"
                value={off ? '' : ot[r.id] ?? ''} disabled={off} onClick={(e) => e.stopPropagation()}
                onChange={(e) => edit(() => setOt({ ...ot, [r.id]: e.target.value }))} aria-label={tx.overtime + ' ' + r.name} />
            </li>
          );
        })}
        {shown.size === 0 && <li className="none">{tx.noMatch}</li>}
      </ul>

      <div className="sendbar">
        {confirming
          ? <div className="confirm">
              <div><b>{tx.confirmTitle}</b> <span className="num">{total}</span> · {tx.presentWord} <b className="num">{here}</b> · {tx.absent} <b className="num">{gone}</b> · {tx.overtime} <b className="num">{otCount}</b></div>
              {gone === 0 && <div className="warn-note">{tx.noAbsence}</div>}
              <div className="d-flex gap-2"><button type="button" className="btn btn-outline-secondary btn-lg" onClick={() => setConfirming(false)}>{tx.back}</button><Send label={tx.confirmSend} busy={tx.sending} /></div>
            </div>
          : <>
              <span className="sum"><b className="num">{here}</b> {tx.presentWord} · <b className="num">{gone}</b> {tx.absent}{otCount > 0 && <> · <b className="num">{otCount}</b> {tx.overtime}</>}</span>
              <button type="button" className="btn btn-primary btn-lg send-btn" onClick={() => setConfirming(true)}>{tx.send}</button>
            </>}
      </div>
    </form>
  );
}
