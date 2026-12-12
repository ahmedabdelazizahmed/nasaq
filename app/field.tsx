export const money = (v: any) => Number(v ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function Field({ label, id, col = 'col-md-4', children }: any) {
  return <div className={col}><label className="form-label small" htmlFor={id}>{label}</label>{children}</div>;
}
export function Empty({ text }: any) { return <p className="p-3 m-0 text-secondary">{text}</p>; }

export const kinds = (t: any): Record<string, string> => ({ car: t('سيارة', 'Car'), pickup: t('بيك أب', 'Pickup'), truck: t('شاحنة', 'Truck'), bus: t('حافلة', 'Bus'), equipment: t('معدة', 'Equipment') });
export const states = (t: any): Record<string, string> => ({ active: t('شغالة', 'Active'), maintenance: t('في الصيانة', 'In maintenance'), retired: t('خارج الخدمة', 'Retired') });
