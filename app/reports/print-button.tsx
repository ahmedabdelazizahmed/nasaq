'use client';
export default function PrintButton({ label }: { label: string }) {
  return <button type="button" className="btn btn-outline-secondary" onClick={() => window.print()}>{label}</button>;
}
