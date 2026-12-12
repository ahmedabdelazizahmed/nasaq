export const hoursSql = `select e.code, e.name_ar, e.name_en,
    count(*) filter (where a.status = 'present')::int present,
    count(*) filter (where a.status = 'absent')::int absent,
    coalesce(sum(a.overtime), 0)::float overtime
  from employees e join attendance a on a.employee_id = e.id and a.state = 'approved' and to_char(a.work_date, 'YYYY-MM') = $1
  group by e.id order by e.code`;
