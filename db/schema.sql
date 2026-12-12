-- نَسَق: schema. Important rules live in the database, not only in the screens.
create extension if not exists btree_gist;

create table tenants (
  id serial primary key,
  name_ar text not null, name_en text not null
);
create table companies (
  id serial primary key,
  tenant_id int not null references tenants,
  name_ar text not null, name_en text not null,
  unique (id, tenant_id)
);
create table users (
  id serial primary key,
  tenant_id int not null references tenants,
  email text not null unique,
  password_hash text not null,
  name_ar text not null, name_en text not null,
  unique (id, tenant_id)
);
create table sites (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  name_ar text not null, name_en text not null,
  unique (id, company_id, tenant_id),
  foreign key (company_id, tenant_id) references companies (id, tenant_id)
);
create table memberships (
  user_id int not null, company_id int not null, tenant_id int not null,
  role text not null check (role in ('hr','supervisor','finance')),
  site_id int,
  primary key (user_id, company_id),
  check ((role = 'supervisor') = (site_id is not null)),
  foreign key (user_id, tenant_id) references users (id, tenant_id),
  foreign key (company_id, tenant_id) references companies (id, tenant_id),
  foreign key (site_id, company_id, tenant_id) references sites (id, company_id, tenant_id)
);
create table employees (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  code text not null,
  name_ar text not null, name_en text not null,
  job_ar text not null, job_en text not null,
  status text not null default 'active' check (status in ('active','on_leave','ended')),
  unique (company_id, code),
  unique (id, company_id, tenant_id),
  foreign key (company_id, tenant_id) references companies (id, tenant_id)
);
create table assignments (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  employee_id int not null, site_id int not null,
  during daterange not null check (not isempty(during)),
  -- a worker cannot be on two sites on the same day
  constraint assignment_no_overlap exclude using gist (employee_id with =, during with &&),
  foreign key (employee_id, company_id, tenant_id) references employees (id, company_id, tenant_id),
  foreign key (site_id, company_id, tenant_id) references sites (id, company_id, tenant_id)
);
create table documents (
  id serial primary key,
  tenant_id int not null, company_id int not null, employee_id int not null,
  kind text not null check (kind in ('iqama','passport','work_permit','insurance')),
  expires_on date not null,
  unique (employee_id, kind),
  foreign key (employee_id, company_id, tenant_id) references employees (id, company_id, tenant_id)
);
create table attendance (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  employee_id int not null, site_id int not null,
  work_date date not null,
  status text not null check (status in ('present','absent')),
  start_time time not null default '07:00', end_time time not null default '16:00',
  overtime numeric(4,2) not null default 0 check (overtime >= 0 and overtime <= 6),
  state text not null default 'submitted' check (state in ('submitted','approved','rejected','cancelled')),
  source text not null default 'supervisor' check (source in ('supervisor','import','device')),
  note text,
  created_by int references users, approved_by int references users,
  -- the time the record occupies: an absence takes the whole day
  during tsrange generated always as (
    case when status = 'absent'
      then tsrange(work_date::timestamp, work_date::timestamp + interval '1 day')
      else tsrange(work_date + start_time,
                   work_date + end_time + case when end_time <= start_time then interval '1 day' else interval '0' end)
    end) stored,
  check (status = 'present' or overtime = 0),
  constraint attendance_no_overlap exclude using gist (employee_id with =, during with &&)
    where (state in ('submitted','approved')),
  foreign key (employee_id, company_id, tenant_id) references employees (id, company_id, tenant_id),
  foreign key (site_id, company_id, tenant_id) references sites (id, company_id, tenant_id)
);
create index on attendance (company_id, work_date, site_id);
create table audit_log (
  id bigserial primary key,
  tenant_id int not null, company_id int not null,
  user_id int, at timestamptz not null default now(),
  table_name text not null, row_id int not null, action text not null,
  before jsonb, after jsonb
);

-- who is asking: the app sets these two values per request
create function app_uid() returns int language sql stable as
  $$ select nullif(current_setting('app.user_id', true), '')::int $$;
create function app_cid() returns int language sql stable as
  $$ select nullif(current_setting('app.company_id', true), '')::int $$;
-- role and site always come from the database, never from the browser
create function app_role() returns text language sql stable security definer set search_path = public as
  $$ select role from memberships where user_id = app_uid() and company_id = app_cid() $$;
create function app_site() returns int language sql stable security definer set search_path = public as
  $$ select site_id from memberships where user_id = app_uid() and company_id = app_cid() $$;

create function login_lookup(p_email text) returns table (id int, password_hash text)
  language sql stable security definer set search_path = public as
  $$ select id, password_hash from users where email = lower(p_email) $$;
create function my_companies(p_user int) returns table (company_id int, role text, name_ar text, name_en text)
  language sql stable security definer set search_path = public as
  $$ select m.company_id, m.role, c.name_ar, c.name_en from memberships m join companies c on c.id = m.company_id
     where m.user_id = p_user order by m.company_id $$;

create function audit() returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  insert into audit_log (tenant_id, company_id, user_id, table_name, row_id, action, before, after)
  values (r.tenant_id, r.company_id, app_uid(), tg_table_name, r.id, lower(tg_op),
          case when tg_op <> 'INSERT' then to_jsonb(old) end, case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return r;
end $$;
create trigger audit_attendance after insert or update on attendance for each row execute function audit();
create trigger audit_assignments after insert or update or delete on assignments for each row execute function audit();

-- attendance rules: who may write what, and when a record is locked
create function attendance_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare r text := app_role();
begin
  if app_uid() is null then return new; end if;            -- seeding only (no signed-in user)
  if tg_op = 'UPDATE' and (new.employee_id, new.site_id, new.work_date, new.company_id, new.tenant_id, new.created_by)
        is distinct from (old.employee_id, old.site_id, old.work_date, old.company_id, old.tenant_id, old.created_by) then
    raise exception 'IDENTITY_LOCKED';
  end if;
  if new.work_date > current_date then raise exception 'FUTURE_DATE'; end if;
  if tg_op = 'INSERT' then
    if new.state <> 'submitted' or new.approved_by is not null then raise exception 'NOT_ALLOWED'; end if;
    new.created_by := app_uid();
    -- a foreman records only workers assigned to the site that day; HR may record a loan
    -- (for example half a day elsewhere); the overlap rule still protects the hours
    if r <> 'hr' and not exists (select 1 from assignments a where a.employee_id = new.employee_id
                   and a.site_id = new.site_id and a.during @> new.work_date) then
      raise exception 'NOT_ASSIGNED';
    end if;
    return new;
  end if;
  if old.state = 'cancelled' then raise exception 'CANCELLED_LOCKED'; end if;
  if new.state = 'approved' and old.state = 'submitted' then
    if r <> 'hr' then raise exception 'NOT_ALLOWED'; end if;
    if old.created_by = app_uid() then raise exception 'SELF_APPROVE'; end if;
    if (new.status, new.overtime, new.start_time, new.end_time) is distinct from
       (old.status, old.overtime, old.start_time, old.end_time) then raise exception 'NOT_ALLOWED'; end if;
    new.approved_by := app_uid();
    return new;
  end if;
  if old.state = 'approved' then
    -- an approved record is never edited: HR cancels it (with a reason) and a new one is entered
    if r <> 'hr' or new.state <> 'cancelled' or coalesce(new.note, '') = '' then raise exception 'APPROVED_LOCKED'; end if;
    if (new.status, new.overtime, new.start_time, new.end_time) is distinct from
       (old.status, old.overtime, old.start_time, old.end_time) then raise exception 'APPROVED_LOCKED'; end if;
    return new;
  end if;
  if new.state = 'approved' then raise exception 'NOT_ALLOWED'; end if;
  if new.state = 'rejected' and r <> 'hr' then raise exception 'NOT_ALLOWED'; end if;
  new.approved_by := null;
  return new;
end $$;
create trigger attendance_guard before insert or update on attendance for each row execute function attendance_guard();

-- row level security: every table is filtered by the current company and role
do $$ declare t text; begin
  foreach t in array array['tenants','companies','users','sites','memberships','employees','assignments','documents','attendance','audit_log'] loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

create policy p_company on companies for select using (id = app_cid() and app_role() is not null);
create policy p_users on users for select using (exists (select 1 from memberships m where m.user_id = users.id and m.company_id = app_cid()) and app_role() is not null);
create policy p_members on memberships for select using (user_id = app_uid());
create policy p_sites on sites for select using (company_id = app_cid() and (app_role() in ('hr','finance') or id = app_site()));
create policy p_assign_read on assignments for select using (company_id = app_cid() and (app_role() in ('hr','finance') or site_id = app_site()));
create policy p_assign_ins on assignments for insert with check (company_id = app_cid() and app_role() = 'hr');
create policy p_assign_upd on assignments for update using (company_id = app_cid() and app_role() = 'hr');
create policy p_assign_del on assignments for delete using (company_id = app_cid() and app_role() = 'hr');
create policy p_emp on employees for select using (company_id = app_cid() and (
  app_role() in ('hr','finance') or exists (select 1 from assignments a where a.employee_id = employees.id and a.site_id = app_site()
     and (upper(a.during) is null or upper(a.during) > current_date - 31))
  or exists (select 1 from attendance t where t.employee_id = employees.id and t.site_id = app_site())));
create policy p_docs on documents for select using (company_id = app_cid() and app_role() = 'hr');
create policy p_att_read on attendance for select using (company_id = app_cid() and (
  app_role() = 'hr' or (app_role() = 'supervisor' and site_id = app_site()) or (app_role() = 'finance' and state = 'approved')));
create policy p_att_ins on attendance for insert with check (company_id = app_cid() and (app_role() = 'hr' or (app_role() = 'supervisor' and site_id = app_site())));
create policy p_att_upd on attendance for update using (company_id = app_cid() and (app_role() = 'hr' or (app_role() = 'supervisor' and site_id = app_site())));
create policy p_audit on audit_log for select using (company_id = app_cid() and app_role() = 'hr');

-- the app connects as app_user, which is NOT the owner, so the policies above apply to it
grant usage on schema public to app_user;
grant select on companies, sites, memberships, employees, assignments, documents, attendance, audit_log to app_user;
grant select (id, tenant_id, name_ar, name_en) on users to app_user;
grant insert, update on attendance to app_user;
grant insert, update, delete on assignments to app_user;
grant usage on all sequences in schema public to app_user;
