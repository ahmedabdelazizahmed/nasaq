'use client';
import { useState } from 'react';

type Flow = { kind: string; role: string; min_value: number };
type Text = Record<string, string>;

// The type of request decides which fields show, and the preview shows who will have to approve it
export default function RequestForm({ action, employee, code, flows, tx, roles, left }: {
  action: any; employee: number; code: string; flows: Flow[]; tx: Text; roles: Record<string, string>; left: number;
}) {
  const [kind, setKind] = useState<'leave' | 'advance'>('leave');
  const [type, setType] = useState('annual');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const days = from && to && to >= from ? Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1 : 0;
  const value = kind === 'leave' ? days : Number(amount || 0);
  const chain = flows.filter((f) => f.kind === kind && f.min_value <= value).map((f) => roles[f.role]);
  const over = kind === 'leave' && type === 'annual' && days > left;
  return (
    <form action={action} className="p-3 d-grid gap-3" style={{ maxWidth: 560 }}>
      <input type="hidden" name="employee" value={employee} /><input type="hidden" name="code" value={code} />
      <fieldset className="d-flex gap-3 border-0 p-0 m-0">
        <legend className="visually-hidden">{tx.kind}</legend>
        <label className="form-check"><input className="form-check-input" type="radio" name="kind" value="leave" checked={kind === 'leave'} onChange={() => setKind('leave')} /> <span className="form-check-label">{tx.leave}</span></label>
        <label className="form-check"><input className="form-check-input" type="radio" name="kind" value="advance" checked={kind === 'advance'} onChange={() => setKind('advance')} /> <span className="form-check-label">{tx.advance}</span></label>
      </fieldset>
      {kind === 'leave' ? <>
        <label>{tx.type}<select className="form-select" name="type" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="annual">{tx.annual}</option><option value="sick">{tx.sick}</option><option value="unpaid">{tx.unpaid}</option></select></label>
        <div className="row g-2">
          <label className="col-sm-6">{tx.from}<input className="form-control" type="date" name="from" required value={from} onChange={(e) => { setFrom(e.target.value); if (!to || to < e.target.value) setTo(e.target.value); }} /></label>
          <label className="col-sm-6">{tx.to}<input className="form-control" type="date" name="to" required value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
        {days > 0 && <div className={'small ' + (over ? 'text-danger' : 'text-secondary')}>{over ? '■ ' : ''}{tx.days.replace('{n}', String(days))}{type === 'annual' && ' — ' + tx.left.replace('{n}', String(left))}</div>}
      </> : <div className="row g-2">
        <label className="col-sm-6">{tx.amount}<input className="form-control ltr" type="number" name="amount" min="1" max="5000" step="1" required value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <label className="col-sm-6">{tx.installments}<select className="form-select" name="installments" defaultValue="1">{[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
      </div>}
      <label>{tx.reason}<input className="form-control" name="reason" maxLength={300} /></label>
      <div className="preview" aria-live="polite">{tx.chain} <b>{value > 0 ? chain.join(' ← ') : '—'}</b></div>
      <div><button className="btn btn-primary">{tx.send}</button></div>
    </form>
  );
}
