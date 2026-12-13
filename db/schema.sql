-- نَسَق: schema. Important rules live in the database, not only in the screens.
create extension if not exists btree_gist;

-- subscription plans: what a customer may have (reference data, edited by the platform owner)
create table plans (
  id serial primary key,
  code text not null unique,
  name_ar text not null, name_en text not null,
  max_companies int not null check (max_companies >= 1),
  max_users int not null check (max_users >= 1),
  price_month numeric(9,2) not null check (price_month >= 0),
  price_extra_user numeric(9,2) not null check (price_extra_user >= 0)
);
insert into plans(code,name_ar,name_en,max_companies,max_users,price_month,price_extra_user) values
  ('starter','الأساسية','Starter',1,5,199,29),
  ('business','الأعمال','Business',3,25,499,25),
  ('enterprise','المؤسسات','Enterprise',10,100,1499,19);
create table tenants (
  id serial primary key,
  name_ar text not null, name_en text not null,
  plan_id int not null default 2 references plans,
  status text not null default 'active' check (status in ('trial','active','suspended')),
  trial_ends date,
  extra_users int not null default 0 check (extra_users >= 0),
  created_on date not null default current_date,
  check ((status = 'trial') = (trial_ends is not null))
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
  active boolean not null default true,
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
-- a customer is usable unless suspended, or on a trial that has ended
create function tenant_ok(p_tenant int) returns boolean language sql stable security definer set search_path = public as
  $$ select exists (select 1 from tenants where id = p_tenant and status <> 'suspended' and not (status = 'trial' and trial_ends < current_date)) $$;
-- role and site always come from the database, never from the browser;
-- a disabled user or a suspended customer gets no role, so every policy refuses them
create function app_role() returns text language sql stable security definer set search_path = public as
  $$ select m.role from memberships m join users u on u.id = m.user_id
     where m.user_id = app_uid() and m.company_id = app_cid() and u.active and tenant_ok(m.tenant_id) $$;
create function app_site() returns int language sql stable security definer set search_path = public as
  $$ select m.site_id from memberships m join users u on u.id = m.user_id
     where m.user_id = app_uid() and m.company_id = app_cid() and u.active and tenant_ok(m.tenant_id) $$;

create function login_lookup(p_email text) returns table (id int, password_hash text, blocked boolean)
  language sql stable security definer set search_path = public as
  $$ select id, password_hash, not (active and tenant_ok(tenant_id)) from users where email = lower(p_email) $$;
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
  if payroll_locked(new.company_id, new.work_date, new.work_date) then raise exception 'MONTH_LOCKED'; end if;
  -- a worker on approved leave cannot be recorded as present on those days
  if new.status = 'present' and (tg_op = 'INSERT' or old.status is distinct from 'present')
     and exists (select 1 from requests q where q.employee_id = new.employee_id and q.kind = 'leave'
                 and q.state = 'approved' and q.span @> new.work_date) then
    raise exception 'ON_LEAVE';
  end if;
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
-- memberships can only be read by their own user, so the check must run with the function owner's rights;
-- otherwise HR could never see the name of the supervisor who entered a request.
create function user_in_company(p_user int) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships m where m.user_id = p_user and m.company_id = app_cid()) $$;
grant execute on function user_in_company(int) to app_user;
create policy p_users on users for select using (user_in_company(users.id) and app_role() is not null);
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


-- ===================== platform owner, subscriptions and limits =====================
-- The owner is NOT a customer user: a separate table, and a session whose user id is negative.
create table platform_owners (
  id serial primary key,
  email text not null unique,
  password_hash text not null,
  name_ar text not null, name_en text not null
);
create table platform_audit (
  id bigserial primary key,
  at timestamptz not null default now(),
  owner_id int, tenant_id int, action text not null, detail jsonb
);
alter table plans enable row level security;
alter table platform_owners enable row level security;
alter table platform_audit enable row level security;
-- no policy and no grant: app_user can only reach these through the functions below

create function app_owner() returns int language sql stable security definer set search_path = public as
  $$ select id from platform_owners where id = -app_uid() $$;
create function require_owner() returns int language plpgsql stable security definer set search_path = public as
  $$ declare o int := app_owner(); begin if o is null then raise exception 'NOT_OWNER'; end if; return o; end $$;
create function owner_login_lookup(p_email text) returns table (id int, password_hash text)
  language sql stable security definer set search_path = public as
  $$ select id, password_hash from platform_owners where email = lower(p_email) $$;
create function owner_me() returns table (name_ar text, name_en text)
  language sql stable security definer set search_path = public as
  $$ select name_ar, name_en from platform_owners where id = app_owner() $$;

-- the limits bite in the database, so no screen or script can go around them
create function enforce_limits() returns trigger language plpgsql security definer set search_path = public as $$
declare lim int; used int;
begin
  perform 1 from tenants where id = new.tenant_id for update;      -- two people adding at once cannot both squeeze in
  if tg_table_name = 'users' then
    if not new.active then return new; end if;
    if tg_op = 'UPDATE' and old.active then return new; end if;
    select p.max_users + t.extra_users into lim from tenants t join plans p on p.id = t.plan_id where t.id = new.tenant_id;
    select count(*) into used from users where tenant_id = new.tenant_id and active and id is distinct from new.id;
    if used >= lim then raise exception 'USER_LIMIT'; end if;
  else
    select p.max_companies into lim from tenants t join plans p on p.id = t.plan_id where t.id = new.tenant_id;
    select count(*) into used from companies where tenant_id = new.tenant_id;
    if used >= lim then raise exception 'COMPANY_LIMIT'; end if;
  end if;
  return new;
end $$;
create trigger users_limit before insert or update of active on users for each row execute function enforce_limits();
create trigger companies_limit before insert on companies for each row execute function enforce_limits();

create function owner_tenants() returns table (
  id int, name_ar text, name_en text, status text, trial_ends date, extra_users int, created_on date,
  plan_id int, plan_ar text, plan_en text, max_companies int, max_users int, price_month numeric, price_extra_user numeric,
  companies int, users int, workers int, usable boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  perform require_owner();
  return query select t.id, t.name_ar, t.name_en, t.status, t.trial_ends, t.extra_users, t.created_on,
    p.id, p.name_ar, p.name_en, p.max_companies, p.max_users, p.price_month, p.price_extra_user,
    (select count(*)::int from companies c where c.tenant_id = t.id),
    (select count(*)::int from users u where u.tenant_id = t.id and u.active),
    (select count(*)::int from employees e where e.tenant_id = t.id and e.status <> 'ended'),
    tenant_ok(t.id)
  from tenants t join plans p on p.id = t.plan_id order by t.id;
end $$;
create function owner_plans() returns setof plans language plpgsql stable security definer set search_path = public as
  $$ begin perform require_owner(); return query select * from plans order by id; end $$;
create function owner_companies(p_tenant int) returns table (id int, name_ar text, name_en text)
  language plpgsql stable security definer set search_path = public as
  $$ begin perform require_owner(); return query select c.id, c.name_ar, c.name_en from companies c where c.tenant_id = p_tenant order by c.id; end $$;
create function owner_log(p_tenant int) returns table (at timestamptz, action text, detail jsonb)
  language plpgsql stable security definer set search_path = public as
  $$ begin perform require_owner(); return query select a.at, a.action, a.detail from platform_audit a where a.tenant_id = p_tenant order by a.id desc limit 20; end $$;

create function owner_update_plan(p_id int, p_companies int, p_users int, p_price numeric, p_extra numeric) returns void
  language plpgsql security definer set search_path = public as $$
declare o int := require_owner();
begin
  if exists (select 1 from tenants t where t.plan_id = p_id and (
       (select count(*) from companies c where c.tenant_id = t.id) > p_companies
    or (select count(*) from users u where u.tenant_id = t.id and u.active) > p_users + t.extra_users)) then
    raise exception 'PLAN_TOO_SMALL';
  end if;
  update plans set max_companies = p_companies, max_users = p_users, price_month = p_price, price_extra_user = p_extra where id = p_id;
  insert into platform_audit(owner_id, action, detail) values (o, 'update_plan', jsonb_build_object('plan', p_id, 'companies', p_companies, 'users', p_users));
end $$;

create function owner_create_tenant(p_name_ar text, p_name_en text, p_plan int, p_trial_days int,
  p_company_ar text, p_company_en text, p_email text, p_admin_ar text, p_admin_en text, p_hash text) returns int
  language plpgsql security definer set search_path = public as $$
declare o int := require_owner(); t int; c int; u int;
begin
  if p_trial_days < 0 or p_trial_days > 90 then raise exception 'BAD_TRIAL'; end if;
  insert into tenants(name_ar, name_en, plan_id, status, trial_ends)
    values (p_name_ar, p_name_en, p_plan, case when p_trial_days > 0 then 'trial' else 'active' end,
            case when p_trial_days > 0 then current_date + p_trial_days end) returning id into t;
  insert into companies(tenant_id, name_ar, name_en) values (t, p_company_ar, p_company_en) returning id into c;
  insert into users(tenant_id, email, password_hash, name_ar, name_en) values (t, lower(p_email), p_hash, p_admin_ar, p_admin_en) returning id into u;
  insert into memberships(user_id, company_id, tenant_id, role) values (u, c, t, 'hr');
  insert into platform_audit(owner_id, tenant_id, action, detail) values (o, t, 'create_tenant', jsonb_build_object('plan', p_plan, 'trial_days', p_trial_days));
  return t;
end $$;

create function owner_set_status(p_tenant int, p_status text) returns void
  language plpgsql security definer set search_path = public as $$
declare o int := require_owner();
begin
  if p_status not in ('active', 'suspended') then raise exception 'BAD_STATUS'; end if;
  update tenants set status = p_status, trial_ends = null where id = p_tenant;
  insert into platform_audit(owner_id, tenant_id, action, detail) values (o, p_tenant, 'set_status', jsonb_build_object('status', p_status));
end $$;
create function owner_extend_trial(p_tenant int, p_days int) returns void
  language plpgsql security definer set search_path = public as $$
declare o int := require_owner();
begin
  if p_days < 1 or p_days > 90 then raise exception 'BAD_TRIAL'; end if;
  update tenants set status = 'trial', trial_ends = greatest(coalesce(trial_ends, current_date), current_date) + p_days where id = p_tenant;
  insert into platform_audit(owner_id, tenant_id, action, detail) values (o, p_tenant, 'extend_trial', jsonb_build_object('days', p_days));
end $$;
create function owner_set_plan(p_tenant int, p_plan int, p_extra int) returns void
  language plpgsql security definer set search_path = public as $$
declare o int := require_owner(); mc int; mu int;
begin
  select max_companies, max_users into mc, mu from plans where id = p_plan;
  if mc is null or p_extra < 0 then raise exception 'BAD_PLAN'; end if;
  if (select count(*) from companies where tenant_id = p_tenant) > mc
     or (select count(*) from users where tenant_id = p_tenant and active) > mu + p_extra then raise exception 'PLAN_TOO_SMALL'; end if;
  update tenants set plan_id = p_plan, extra_users = p_extra where id = p_tenant;
  insert into platform_audit(owner_id, tenant_id, action, detail) values (o, p_tenant, 'set_plan', jsonb_build_object('plan', p_plan, 'extra_users', p_extra));
end $$;
create function owner_add_company(p_tenant int, p_ar text, p_en text) returns int
  language plpgsql security definer set search_path = public as $$
declare o int := require_owner(); c int;
begin
  insert into companies(tenant_id, name_ar, name_en) values (p_tenant, p_ar, p_en) returning id into c;
  insert into platform_audit(owner_id, tenant_id, action, detail) values (o, p_tenant, 'add_company', jsonb_build_object('company', c));
  return c;
end $$;

-- what HR sees of its own subscription, and the user list HR manages
create function my_plan() returns table (plan_ar text, plan_en text, status text, trial_ends date, max_users int, extra_users int, used_users int, max_companies int, companies int)
  language sql stable security definer set search_path = public as
  $$ select p.name_ar, p.name_en, t.status, t.trial_ends, p.max_users, t.extra_users,
            (select count(*)::int from users u where u.tenant_id = t.id and u.active), p.max_companies,
            (select count(*)::int from companies c where c.tenant_id = t.id)
     from companies c0 join tenants t on t.id = c0.tenant_id join plans p on p.id = t.plan_id
     where c0.id = app_cid() and app_role() = 'hr' $$;
create function hr_users() returns table (id int, email text, name_ar text, name_en text, role text, site_id int, active boolean)
  language sql stable security definer set search_path = public as
  $$ select u.id, u.email, u.name_ar, u.name_en, m.role, m.site_id, u.active
     from memberships m join users u on u.id = m.user_id where m.company_id = app_cid() and app_role() = 'hr' order by u.id $$;
create function hr_add_user(p_email text, p_ar text, p_en text, p_hash text, p_role text, p_site int) returns int
  language plpgsql security definer set search_path = public as $$
declare t int; u int;
begin
  if app_role() is distinct from 'hr' then raise exception 'NOT_ALLOWED'; end if;
  select tenant_id into t from companies where id = app_cid();
  insert into users(tenant_id, email, password_hash, name_ar, name_en) values (t, lower(p_email), p_hash, p_ar, p_en) returning id into u;
  insert into memberships(user_id, company_id, tenant_id, role, site_id) values (u, app_cid(), t, p_role, p_site);
  insert into audit_log(tenant_id, company_id, user_id, table_name, row_id, action, after)
    values (t, app_cid(), app_uid(), 'users', u, 'add_user', jsonb_build_object('role', p_role, 'site_id', p_site));
  return u;
end $$;
create function hr_set_user_active(p_user int, p_active boolean) returns void
  language plpgsql security definer set search_path = public as $$
begin
  if app_role() is distinct from 'hr' then raise exception 'NOT_ALLOWED'; end if;
  if p_user = app_uid() then raise exception 'SELF_DISABLE'; end if;
  if not exists (select 1 from memberships where user_id = p_user and company_id = app_cid()) then raise exception 'NOT_ALLOWED'; end if;
  update users set active = p_active where id = p_user;
  insert into audit_log(tenant_id, company_id, user_id, table_name, row_id, action, after)
    values ((select tenant_id from companies where id = app_cid()), app_cid(), app_uid(), 'users', p_user, case when p_active then 'enable_user' else 'disable_user' end, null);
end $$;


-- ===================== leave and advance requests, with approval levels =====================
-- Workers do not sign in. A foreman or HR enters the request for the worker; the approval chain
-- is decided when the request is submitted and then kept on the request (a later change to the
-- rules never rewrites a request already in flight).
create table approval_flows (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  kind text not null check (kind in ('leave','advance')),
  step_no int not null check (step_no between 1 and 3),
  role text not null check (role in ('hr','supervisor','finance')),
  min_value numeric not null default 0,       -- the step applies from this many days (leave) or this amount (advance)
  unique (company_id, kind, step_no),
  foreign key (company_id, tenant_id) references companies (id, tenant_id)
);
create table requests (
  id serial primary key,
  tenant_id int not null, company_id int not null, employee_id int not null,
  kind text not null check (kind in ('leave','advance')),
  leave_type text check (leave_type in ('annual','sick','unpaid')),
  from_date date, to_date date,
  days int generated always as (to_date - from_date + 1) stored,
  amount numeric(10,2), installments int,
  reason text not null default '',
  state text not null default 'pending' check (state in ('pending','approved','rejected','cancelled')),
  step int not null default 1, steps int not null check (steps between 1 and 3),
  created_by int references users, created_at timestamptz not null default now(),
  decided_at timestamptz, note text,
  span daterange generated always as (case when kind = 'leave' then daterange(from_date, to_date, '[]') end) stored,
  constraint requests_leave_check check (kind <> 'leave' or (leave_type is not null and from_date is not null and to_date >= from_date and amount is null and installments is null)),
  constraint requests_advance_check check (kind <> 'advance' or (amount > 0 and amount <= 5000 and installments between 1 and 6 and leave_type is null and from_date is null and to_date is null)),
  -- the same worker cannot have two open or approved leaves on the same day
  constraint leave_no_overlap exclude using gist (employee_id with =, span with &&) where (kind = 'leave' and state in ('pending','approved')),
  foreign key (employee_id, company_id, tenant_id) references employees (id, company_id, tenant_id)
);
create index on requests (company_id, state, created_at);
create unique index one_open_advance on requests (employee_id) where kind = 'advance' and state = 'pending';
create table approval_steps (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  request_id int not null references requests,
  step_no int not null, role text not null,
  state text not null default 'waiting' check (state in ('waiting','approved','rejected')),
  decided_by int references users, decided_at timestamptz, note text,
  unique (request_id, step_no)
);
-- every company starts with the same two chains; HR approves, and the longer or larger ones also go to finance
create function default_flows() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into approval_flows (tenant_id, company_id, kind, step_no, role, min_value) values
    (new.tenant_id, new.id, 'leave', 1, 'hr', 0), (new.tenant_id, new.id, 'leave', 2, 'finance', 15),
    (new.tenant_id, new.id, 'advance', 1, 'hr', 0), (new.tenant_id, new.id, 'advance', 2, 'finance', 1000);
  return new;
end $$;
create trigger companies_flows after insert on companies for each row execute function default_flows();
create trigger audit_requests after insert or update on requests for each row execute function audit();
create trigger audit_steps after insert or update on approval_steps for each row execute function audit();

alter table approval_flows enable row level security;
alter table requests enable row level security;
alter table approval_steps enable row level security;

-- reads the steps without going through their policy (avoids a loop between the two policies)
create function chain_has_role(p_request int, p_role text) returns boolean language sql stable security definer set search_path = public as
  $$ select exists (select 1 from approval_steps where request_id = p_request and role = p_role) $$;

create policy p_flows on approval_flows for select using (company_id = app_cid() and app_role() is not null);
create policy p_req on requests for select using (company_id = app_cid() and (
  app_role() = 'hr' or created_by = app_uid()
  or (app_role() = 'finance' and chain_has_role(id, 'finance'))
  or (app_role() = 'supervisor' and kind = 'leave' and exists (select 1 from employees e where e.id = requests.employee_id))));
create policy p_steps on approval_steps for select using (company_id = app_cid() and exists (select 1 from requests r where r.id = approval_steps.request_id));
grant select on approval_flows, requests, approval_steps to app_user;

-- the yearly annual-leave allowance (days); a real system would keep this per company
create function leave_allowance() returns int language sql immutable as $$ select 21 $$;

-- days of annual leave already taken or waiting for a worker inside one calendar year (a leave that
-- crosses New Year counts each part in its own year)
create function leave_used(p_employee int, p_year int) returns int language sql stable security definer set search_path = public as
  $$ select coalesce(sum(greatest(0, least(to_date, make_date(p_year, 12, 31)) - greatest(from_date, make_date(p_year, 1, 1)) + 1)), 0)::int
     from requests
     where employee_id = p_employee and kind = 'leave' and leave_type = 'annual' and state in ('pending','approved')
       and company_id = app_cid() $$;

create function submit_request(p_employee int, p_kind text, p_type text, p_from date, p_to date, p_amount numeric, p_inst int, p_reason text)
returns int language plpgsql security definer set search_path = public as $$
declare r text := app_role(); e employees%rowtype; v numeric; n int; new_id int; roles text[]; y int;
begin
  if app_uid() is null or r not in ('hr','supervisor') then raise exception 'NOT_ALLOWED'; end if;
  select * into e from employees where id = p_employee and company_id = app_cid() for update;
  if not found or e.status = 'ended' then raise exception 'NOT_ALLOWED'; end if;
  if r = 'supervisor' and not exists (select 1 from assignments a where a.employee_id = e.id and a.site_id = app_site() and a.during @> current_date) then
    raise exception 'NOT_ASSIGNED';
  end if;
  if p_kind = 'leave' then
    if p_type not in ('annual','sick','unpaid') or p_from is null or p_to is null or p_to < p_from then raise exception 'BAD_DATES'; end if;
    if p_from < current_date - 7 then raise exception 'PAST_DATE'; end if;
    v := p_to - p_from + 1;
    if v > 60 then raise exception 'TOO_LONG'; end if;
    if payroll_locked(app_cid(), p_from, p_to) then raise exception 'MONTH_LOCKED'; end if;
    if p_type = 'annual' then
      for y in extract(year from p_from)::int .. extract(year from p_to)::int loop
        if leave_used(e.id, y) + greatest(0, least(p_to, make_date(y, 12, 31)) - greatest(p_from, make_date(y, 1, 1)) + 1) > leave_allowance() then
          raise exception 'NO_BALANCE';
        end if;
      end loop;
    end if;
  elsif p_kind = 'advance' then
    if p_amount is null or p_amount <= 0 or p_amount > 5000 or p_inst is null or p_inst not between 1 and 6 then raise exception 'BAD_AMOUNT'; end if;
    if exists (select 1 from requests q where q.employee_id = e.id and q.kind = 'advance' and q.state = 'pending') then raise exception 'OPEN_ADVANCE'; end if;
    v := p_amount;
  else raise exception 'NOT_ALLOWED';
  end if;
  select array_agg(f.role order by f.step_no) into roles from approval_flows f
    where f.company_id = app_cid() and f.kind = p_kind and f.min_value <= v;
  n := coalesce(cardinality(roles), 0);
  if n = 0 then raise exception 'NO_FLOW'; end if;
  insert into requests (tenant_id, company_id, employee_id, kind, leave_type, from_date, to_date, amount, installments, reason, steps, created_by)
  values (e.tenant_id, e.company_id, e.id, p_kind, case when p_kind = 'leave' then p_type end,
          case when p_kind = 'leave' then p_from end, case when p_kind = 'leave' then p_to end,
          case when p_kind = 'advance' then p_amount end, case when p_kind = 'advance' then p_inst end,
          left(coalesce(p_reason, ''), 300), n, app_uid())
  returning requests.id into new_id;
  for i in 1..n loop
    insert into approval_steps (tenant_id, company_id, request_id, step_no, role) values (e.tenant_id, e.company_id, new_id, i, roles[i]);
  end loop;
  return new_id;
end $$;

create function decide_request(p_id int, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare q requests%rowtype; s approval_steps%rowtype; r text := app_role();
begin
  if app_uid() is null or r is null then raise exception 'NOT_ALLOWED'; end if;
  select * into q from requests where id = p_id and company_id = app_cid() for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if q.state <> 'pending' then raise exception 'NOT_PENDING'; end if;
  select * into s from approval_steps where request_id = q.id and step_no = q.step for update;
  if s.role <> r then raise exception 'NOT_YOUR_TURN'; end if;
  if r = 'supervisor' and not exists (select 1 from assignments a where a.employee_id = q.employee_id and a.site_id = app_site() and a.during @> current_date) then
    raise exception 'NOT_ASSIGNED';
  end if;
  if q.created_by = app_uid() then raise exception 'SELF_APPROVE'; end if;
  if exists (select 1 from approval_steps o where o.request_id = q.id and o.decided_by = app_uid()) then raise exception 'ALREADY_DECIDED'; end if;
  if not p_approve and coalesce(btrim(p_note), '') = '' then raise exception 'NOTE_REQUIRED'; end if;
  update approval_steps set state = case when p_approve then 'approved' else 'rejected' end,
         decided_by = app_uid(), decided_at = now(), note = left(nullif(btrim(p_note), ''), 300)
   where id = s.id;
  if not p_approve then
    update requests set state = 'rejected', decided_at = now(), note = left(nullif(btrim(p_note), ''), 300) where id = q.id;
  elsif q.step < q.steps then
    update requests set step = step + 1 where id = q.id;
  else
    if q.kind = 'leave' and payroll_locked(q.company_id, q.from_date, q.to_date) then raise exception 'MONTH_LOCKED'; end if;
    -- the last approval: a leave cannot cover days where the worker was already recorded present
    if q.kind = 'leave' and exists (select 1 from attendance a where a.employee_id = q.employee_id and a.status = 'present'
         and a.state in ('submitted','approved') and q.span @> a.work_date) then
      raise exception 'ATTENDANCE_CONFLICT';
    end if;
    update requests set state = 'approved', decided_at = now() where id = q.id;
  end if;
end $$;

create function cancel_request(p_id int, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare q requests%rowtype; r text := app_role();
begin
  if app_uid() is null or r is null then raise exception 'NOT_ALLOWED'; end if;
  select * into q from requests where id = p_id and company_id = app_cid() for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if q.state = 'pending' then
    if q.created_by is distinct from app_uid() and r <> 'hr' then raise exception 'NOT_ALLOWED'; end if;
  elsif q.state = 'approved' then
    -- an approved request is cancelled only by HR, with a written reason; a leave already over stays as history
    if r <> 'hr' or coalesce(btrim(p_note), '') = '' then raise exception 'APPROVED_LOCKED'; end if;
    if q.kind = 'leave' and q.to_date < current_date then raise exception 'PAST_LOCKED'; end if;
    if q.kind = 'leave' and payroll_locked(q.company_id, q.from_date, q.to_date) then raise exception 'MONTH_LOCKED'; end if;
    if q.kind = 'advance' and exists (select 1 from advance_deductions d where d.request_id = q.id) then raise exception 'ADVANCE_STARTED'; end if;
  else raise exception 'NOT_PENDING';
  end if;
  update requests set state = 'cancelled', decided_at = now(), note = left(nullif(btrim(p_note), ''), 300) where id = q.id;
end $$;


-- ===================== payroll =====================
-- Rules (kept simple and written down so they can be changed with the client):
--  * daily-paid workers: pay = (days present + paid leave days) x daily wage; annual and sick leave are paid, unpaid leave and absence are not
--  * Friday is the weekly day off; a paid leave does not count Fridays
--  * overtime = hours x (daily wage / 8) x the company's overtime factor (1.5 unless HR changes it; each run keeps the factor it was built with)
--  * allowances and penalties are entered by HR for a month before the run is built; a penalty never takes more than the pay it comes from
--  * an approved advance is taken back in instalments from the month it was approved (the last instalment takes the remainder);
--    a deduction never takes more than the month's pay, and what is left over moves to the next month
--  * HR builds the run, finance (a different person) approves it after the month has ended, then marks it paid (simulated: no bank file)
--  * after approval, attendance and leave of that month are locked
create table wages (
  id serial primary key,
  tenant_id int not null, company_id int not null, employee_id int not null unique,
  daily_wage numeric(8,2) not null check (daily_wage > 0 and daily_wage <= 2000),
  foreign key (employee_id, company_id, tenant_id) references employees (id, company_id, tenant_id)
);
create table payroll_runs (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  month date not null check (month = date_trunc('month', month)::date),
  state text not null default 'draft' check (state in ('draft','approved','paid')),
  fingerprint text,
  built_by int references users, built_at timestamptz not null default now(),
  approved_by int references users, approved_at timestamptz,
  paid_by int references users, paid_at timestamptz,
  note text,
  unique (company_id, month),
  foreign key (company_id, tenant_id) references companies (id, tenant_id)
);
create table payroll_lines (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  run_id int not null references payroll_runs on delete cascade,
  employee_id int not null,
  present_days int not null, paid_leave_days int not null, unpaid_leave_days int not null, absent_days int not null, unrecorded_days int not null,
  overtime_hours numeric(6,2) not null, daily_wage numeric(8,2) not null,
  overtime_mult numeric(3,2) not null default 1.5,
  base numeric(12,2) not null, overtime_pay numeric(12,2) not null,
  allowances numeric(12,2) not null default 0, penalties numeric(12,2) not null default 0, penalties_asked numeric(12,2) not null default 0,
  advance_deduction numeric(12,2) not null default 0,
  net numeric(12,2) generated always as (base + overtime_pay + allowances - penalties - advance_deduction) stored,
  check (advance_deduction >= 0 and allowances >= 0 and penalties >= 0 and net >= 0),
  unique (run_id, employee_id),
  foreign key (employee_id, company_id, tenant_id) references employees (id, company_id, tenant_id)
);
create table advance_deductions (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  run_id int not null references payroll_runs on delete cascade,
  request_id int not null references requests,
  installment_no int not null, amount numeric(10,2) not null check (amount > 0),
  unique (run_id, request_id)
);
create trigger audit_wages after insert or update on wages for each row execute function audit();
create trigger audit_payroll_runs after insert or update on payroll_runs for each row execute function audit();

-- backstop below the functions: a paid run, and the lines of a run that is not a draft, never change
create function payroll_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'payroll_runs' then
    if tg_op = 'DELETE' then
      if old.state <> 'draft' then raise exception 'RUN_LOCKED'; end if;
      return old;
    end if;
    if tg_op = 'UPDATE' and old.state = 'paid' then raise exception 'RUN_LOCKED'; end if;
    return new;
  end if;
  -- lines and deductions: look at the state of the run they belong to
  if tg_op = 'DELETE' then
    if exists (select 1 from payroll_runs r where r.id = old.run_id and r.state <> 'draft') then raise exception 'RUN_LOCKED'; end if;
    return old;
  end if;
  if exists (select 1 from payroll_runs r where r.id = new.run_id and r.state <> 'draft') then raise exception 'RUN_LOCKED'; end if;
  return new;
end $$;
create trigger payroll_runs_guard before update or delete on payroll_runs for each row execute function payroll_guard();
create trigger payroll_lines_guard before insert or update or delete on payroll_lines for each row execute function payroll_guard();
create trigger advance_deductions_guard before insert or update or delete on advance_deductions for each row execute function payroll_guard();

alter table wages enable row level security;
alter table payroll_runs enable row level security;
alter table payroll_lines enable row level security;
alter table advance_deductions enable row level security;
create policy p_wages on wages for select using (company_id = app_cid() and app_role() in ('hr','finance'));
create policy p_runs on payroll_runs for select using (company_id = app_cid() and app_role() in ('hr','finance'));
create policy p_lines on payroll_lines for select using (company_id = app_cid() and app_role() in ('hr','finance'));
create policy p_deds on advance_deductions for select using (company_id = app_cid() and app_role() in ('hr','finance'));
grant select on wages, payroll_runs, payroll_lines, advance_deductions to app_user;

-- company pay rules (one row per company, made the first time HR saves them) and the month's allowances and penalties
create table pay_settings (
  id serial primary key,
  tenant_id int not null, company_id int not null unique,
  overtime_multiplier numeric(3,2) not null default 1.5 check (overtime_multiplier between 1 and 3),
  foreign key (company_id, tenant_id) references companies (id, tenant_id)
);
create table payroll_adjustments (
  id serial primary key,
  tenant_id int not null, company_id int not null, employee_id int not null,
  month date not null check (month = date_trunc('month', month)::date),
  kind text not null check (kind in ('allowance','penalty')),
  amount numeric(10,2) not null check (amount > 0 and amount <= 5000),
  note text not null check (btrim(note) <> '' and length(note) <= 120),
  created_by int references users, created_at timestamptz not null default now(),
  foreign key (employee_id, company_id, tenant_id) references employees (id, company_id, tenant_id)
);
create index on payroll_adjustments (company_id, month);
alter table pay_settings enable row level security;
alter table payroll_adjustments enable row level security;
create policy p_pay_settings on pay_settings for select using (company_id = app_cid() and app_role() in ('hr','finance'));
create policy p_adjustments on payroll_adjustments for select using (company_id = app_cid() and app_role() in ('hr','finance'));
grant select on pay_settings, payroll_adjustments to app_user;
create trigger audit_pay_settings after insert or update on pay_settings for each row execute function audit();
create trigger audit_payroll_adjustments after insert or delete on payroll_adjustments for each row execute function audit();
create trigger audit_approval_flows after update on approval_flows for each row execute function audit();

-- backstop below the functions: nothing is added to or taken from a month whose payroll is approved or paid
create function adjustment_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare r payroll_adjustments%rowtype;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  if payroll_locked(r.company_id, r.month, r.month) then raise exception 'MONTH_LOCKED'; end if;
  return r;
end $$;
create trigger payroll_adjustments_guard before insert or delete on payroll_adjustments for each row execute function adjustment_guard();

create function pay_overtime_mult() returns numeric language sql stable security definer set search_path = public as
  $$ select coalesce((select overtime_multiplier from pay_settings where company_id = app_cid()), 1.5) $$;

-- is any day between the two dates inside a month whose payroll is approved or paid
create function payroll_locked(p_company int, p_from date, p_to date) returns boolean
  language sql stable security definer set search_path = public as
  $$ select exists (select 1 from payroll_runs r where r.company_id = p_company and r.state in ('approved','paid')
       and r.month between date_trunc('month', p_from)::date and date_trunc('month', p_to)::date) $$;

create function set_wage(p_employee int, p_wage numeric) returns void
  language plpgsql security definer set search_path = public as $$
declare e employees%rowtype;
begin
  perform guard('hr');
  select * into e from employees where id = p_employee and company_id = app_cid();
  if not found then raise exception 'NOT_FOUND'; end if;
  insert into wages (tenant_id, company_id, employee_id, daily_wage) values (e.tenant_id, e.company_id, e.id, p_wage)
    on conflict (employee_id) do update set daily_wage = excluded.daily_wage;
end $$;

-- the month's raw numbers per worker (the same function feeds the build and the staleness check at approval)
create function payroll_calc(p_month date) returns table (employee_id int, present int, paid_leave int, unpaid_leave int, absent int, unrecorded int, overtime numeric, wage numeric)
language sql stable security definer set search_path = public as $$
  with m as (select p_month s, (p_month + interval '1 month - 1 day')::date e),
  days as (select d::date d from m, generate_series(m.s::timestamp, least(m.e, current_date)::timestamp, interval '1 day') d where extract(dow from d) <> 5),
  att as (select a.employee_id, a.work_date, a.status, a.overtime, a.state from attendance a, m
          where a.company_id = app_cid() and a.state in ('submitted','approved') and a.work_date between m.s and m.e),
  lv as (select q.employee_id, q.leave_type, d.d from requests q cross join days d
          where q.company_id = app_cid() and q.kind = 'leave' and q.state = 'approved' and q.span @> d.d
            and not exists (select 1 from att x where x.employee_id = q.employee_id and x.work_date = d.d and x.status = 'present')),
  asg as (select a.employee_id, d.d from assignments a join days d on a.during @> d.d where a.company_id = app_cid()),
  people as (select att.employee_id from att union select lv.employee_id from lv union select asg.employee_id from asg)
  select p.employee_id,
    (select count(*) from att x where x.employee_id = p.employee_id and x.state = 'approved' and x.status = 'present')::int,
    (select count(*) from lv x where x.employee_id = p.employee_id and x.leave_type in ('annual','sick'))::int,
    (select count(*) from lv x where x.employee_id = p.employee_id and x.leave_type = 'unpaid')::int,
    (select count(*) from att x where x.employee_id = p.employee_id and x.state = 'approved' and x.status = 'absent'
        and not exists (select 1 from lv z where z.employee_id = x.employee_id and z.d = x.work_date))::int,
    (select count(*) from asg x where x.employee_id = p.employee_id
        and not exists (select 1 from att y where y.employee_id = x.employee_id and y.work_date = x.d)
        and not exists (select 1 from lv z where z.employee_id = x.employee_id and z.d = x.d))::int,
    (select coalesce(sum(x.overtime), 0) from att x where x.employee_id = p.employee_id and x.state = 'approved' and x.status = 'present'),
    (select w.daily_wage from wages w where w.employee_id = p.employee_id)
  from people p
  where app_role() in ('hr','finance')
$$;

-- approved advances that can be taken back in this month, with what was already taken in earlier months
create function payroll_advances(p_month date) returns table (request_id int, employee_id int, amount numeric, installments int, taken int, paid numeric)
language sql stable security definer set search_path = public as $$
  select q.id, q.employee_id, q.amount, q.installments,
    (select count(*) from advance_deductions d join payroll_runs r on r.id = d.run_id where d.request_id = q.id and r.month < p_month)::int,
    (select coalesce(sum(d.amount), 0) from advance_deductions d join payroll_runs r on r.id = d.run_id where d.request_id = q.id and r.month < p_month)
  from requests q
  where q.company_id = app_cid() and q.kind = 'advance' and q.state = 'approved'
    and q.decided_at::date <= (p_month + interval '1 month - 1 day')::date
    and app_role() in ('hr','finance')
  order by q.id
$$;

create function payroll_fingerprint(p_month date) returns text
language sql stable security definer set search_path = public as $$
  select md5(coalesce((select string_agg(concat_ws(':', c.employee_id, c.present, c.paid_leave, c.unpaid_leave, c.absent, c.unrecorded, c.overtime, c.wage), ',' order by c.employee_id) from payroll_calc(p_month) c), '')
    || '|' || coalesce((select string_agg(concat_ws(':', a.request_id, a.amount - a.paid, a.taken), ',' order by a.request_id) from payroll_advances(p_month) a where a.amount > a.paid), '')
    || '|' || pay_overtime_mult()::text
    || '|' || coalesce((select string_agg(concat_ws(':', x.id, x.employee_id, x.kind, x.amount), ',' order by x.id) from payroll_adjustments x where x.company_id = app_cid() and x.month = date_trunc('month', p_month)::date), ''))
$$;

create function payroll_build(p_month date) returns int
language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; run payroll_runs%rowtype; had boolean; t int; a record; ln payroll_lines%rowtype; planned numeric; d numeric; mult numeric := pay_overtime_mult();
begin
  perform guard('hr');
  if m > date_trunc('month', current_date)::date or m < date_trunc('month', current_date - interval '12 months')::date then raise exception 'BAD_MONTH'; end if;
  select tenant_id into t from companies where id = app_cid();
  select * into run from payroll_runs where company_id = app_cid() and month = m for update;
  had := found;
  if had and run.state <> 'draft' then raise exception 'RUN_LOCKED'; end if;
  -- runs are built in order: advances taken back in a later month depend on this one
  if exists (select 1 from payroll_runs r where r.company_id = app_cid() and r.month > m) then raise exception 'NEWER_RUN'; end if;
  if exists (select 1 from payroll_calc(m) c where c.wage is null) then raise exception 'NO_WAGE'; end if;
  if not had then
    insert into payroll_runs (tenant_id, company_id, month, built_by) values (t, app_cid(), m, app_uid()) returning * into run;
  else
    delete from advance_deductions where run_id = run.id;
    delete from payroll_lines where run_id = run.id;
    update payroll_runs set built_by = app_uid(), built_at = now() where id = run.id;
  end if;
  insert into payroll_lines (tenant_id, company_id, run_id, employee_id, present_days, paid_leave_days, unpaid_leave_days, absent_days, unrecorded_days,
                             overtime_hours, daily_wage, overtime_mult, base, overtime_pay, allowances, penalties_asked, penalties)
    select t, app_cid(), run.id, c.employee_id, c.present, c.paid_leave, c.unpaid_leave, c.absent, c.unrecorded, c.overtime, c.wage, mult,
           round(c.wage * (c.present + c.paid_leave), 2), round(c.overtime * c.wage / 8 * mult, 2),
           coalesce(j.allow, 0), coalesce(j.pen, 0),
           least(coalesce(j.pen, 0), round(c.wage * (c.present + c.paid_leave), 2) + round(c.overtime * c.wage / 8 * mult, 2) + coalesce(j.allow, 0))
    from payroll_calc(m) c
    left join (select employee_id, sum(amount) filter (where kind = 'allowance') allow, sum(amount) filter (where kind = 'penalty') pen
               from payroll_adjustments where company_id = app_cid() and month = m group by employee_id) j on j.employee_id = c.employee_id;
  -- an allowance or penalty for a worker who has no pay line this month would silently be lost: stop and say so
  if exists (select 1 from payroll_adjustments x where x.company_id = app_cid() and x.month = m
             and not exists (select 1 from payroll_lines l where l.run_id = run.id and l.employee_id = x.employee_id)) then raise exception 'ADJ_NO_LINE'; end if;
  for a in select * from payroll_advances(m) x where x.amount > x.paid and exists (select 1 from payroll_lines l where l.run_id = run.id and l.employee_id = x.employee_id) loop
    select * into ln from payroll_lines where run_id = run.id and employee_id = a.employee_id for update;
    planned := case when a.taken + 1 >= a.installments then a.amount - a.paid else least(a.amount - a.paid, round(a.amount / a.installments, 2)) end;
    d := least(planned, ln.net);
    if d > 0 then
      insert into advance_deductions (tenant_id, company_id, run_id, request_id, installment_no, amount) values (t, app_cid(), run.id, a.request_id, a.taken + 1, d);
      update payroll_lines set advance_deduction = advance_deduction + d where id = ln.id;
    end if;
  end loop;
  update payroll_runs set fingerprint = payroll_fingerprint(m) where id = run.id;
  return run.id;
end $$;

create function payroll_approve(p_id int) returns void
language plpgsql security definer set search_path = public as $$
declare run payroll_runs%rowtype;
begin
  perform guard('finance');
  select * into run from payroll_runs where id = p_id and company_id = app_cid() for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if run.state <> 'draft' then raise exception 'NOT_DRAFT'; end if;
  if run.built_by = app_uid() then raise exception 'SELF_APPROVE'; end if;
  if current_date <= (run.month + interval '1 month - 1 day')::date then raise exception 'MONTH_NOT_ENDED'; end if;
  if exists (select 1 from attendance a where a.company_id = run.company_id and a.state = 'submitted'
             and a.work_date between run.month and (run.month + interval '1 month - 1 day')::date) then raise exception 'ATTENDANCE_WAITING'; end if;
  if not exists (select 1 from payroll_lines where run_id = run.id) then raise exception 'EMPTY_RUN'; end if;
  -- the numbers behind the run must still be the numbers the run was built from
  if run.fingerprint is distinct from payroll_fingerprint(run.month) then raise exception 'STALE_RUN'; end if;
  update payroll_runs set state = 'approved', approved_by = app_uid(), approved_at = now() where id = run.id;
end $$;

create function payroll_pay(p_id int) returns void
language plpgsql security definer set search_path = public as $$
declare run payroll_runs%rowtype;
begin
  perform guard('finance');
  select * into run from payroll_runs where id = p_id and company_id = app_cid() for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if run.state <> 'approved' then raise exception 'NOT_APPROVED'; end if;
  update payroll_runs set state = 'paid', paid_by = app_uid(), paid_at = now() where id = run.id;
end $$;

create function payroll_reopen(p_id int, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare run payroll_runs%rowtype;
begin
  perform guard('finance');
  select * into run from payroll_runs where id = p_id and company_id = app_cid() for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if run.state <> 'approved' then raise exception 'NOT_APPROVED'; end if;
  if coalesce(btrim(p_note), '') = '' then raise exception 'NOTE_REQUIRED'; end if;
  update payroll_runs set state = 'draft', approved_by = null, approved_at = null, note = left(btrim(p_note), 300) where id = run.id;
end $$;

create function payroll_discard(p_id int) returns void
language plpgsql security definer set search_path = public as $$
declare run payroll_runs%rowtype;
begin
  perform guard('hr');
  select * into run from payroll_runs where id = p_id and company_id = app_cid() for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if run.state <> 'draft' then raise exception 'NOT_DRAFT'; end if;
  insert into audit_log(tenant_id, company_id, user_id, table_name, row_id, action, before) values (run.tenant_id, run.company_id, app_uid(), 'payroll_runs', run.id, 'discard', to_jsonb(run));
  delete from payroll_runs where id = run.id;
end $$;

-- ============ projects and labor cost ============
-- A project groups sites. Its cost is the approved days worked on its sites, priced with the worker's daily wage.
create table projects (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  code text not null,
  name_ar text not null, name_en text not null,
  budget numeric(12,2) not null,
  starts_on date not null, ends_on date,
  state text not null default 'active',
  created_by int references users, created_at timestamptz not null default now(),
  constraint projects_code_check check (code ~ '^[A-Z0-9-]{2,12}$'),
  constraint projects_name_check check (length(btrim(name_ar)) between 2 and 120 and length(btrim(name_en)) between 2 and 120),
  constraint projects_budget_check check (budget > 0 and budget <= 100000000),
  constraint projects_dates_check check (ends_on is null or ends_on >= starts_on),
  constraint projects_state_check check (state in ('active','closed')),
  constraint projects_code_unique unique (company_id, code),
  unique (id, company_id, tenant_id),
  foreign key (company_id, tenant_id) references companies (id, tenant_id)
);
alter table sites add column project_id int;
alter table sites add foreign key (project_id, company_id, tenant_id) references projects (id, company_id, tenant_id);
create trigger audit_projects after insert or update on projects for each row execute function audit();
create trigger audit_sites after update on sites for each row execute function audit();

alter table projects enable row level security;
create policy p_projects on projects for select using (company_id = app_cid() and app_role() in ('hr','finance'));
grant select on projects to app_user;

create function create_project(p_code text, p_name_ar text, p_name_en text, p_budget numeric, p_starts date, p_ends date) returns int
language plpgsql security definer set search_path = public as $$
declare t int; id int;
begin
  perform guard('hr');
  select tenant_id into t from companies where companies.id = app_cid();
  insert into projects (tenant_id, company_id, code, name_ar, name_en, budget, starts_on, ends_on, created_by)
    values (t, app_cid(), upper(btrim(p_code)), btrim(p_name_ar), btrim(p_name_en), p_budget, p_starts, p_ends, app_uid()) returning projects.id into id;
  return id;
end $$;

create function update_project(p_id int, p_name_ar text, p_name_en text, p_budget numeric, p_starts date, p_ends date) returns void
language plpgsql security definer set search_path = public as $$
declare pr projects%rowtype;
begin
  perform guard('hr');
  select * into pr from projects where id = p_id and company_id = app_cid() for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if pr.state <> 'active' then raise exception 'PROJECT_CLOSED'; end if;
  update projects set name_ar = btrim(p_name_ar), name_en = btrim(p_name_en), budget = p_budget, starts_on = p_starts, ends_on = p_ends where id = pr.id;
end $$;

create function set_project_state(p_id int, p_state text) returns void
language plpgsql security definer set search_path = public as $$
declare pr projects%rowtype;
begin
  perform guard('hr');
  if p_state not in ('active','closed') then raise exception 'projects_state_check'; end if;
  select * into pr from projects where id = p_id and company_id = app_cid() for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  update projects set state = p_state where id = pr.id;
end $$;

-- p_project null takes the site out of its project
create function link_site(p_site int, p_project int) returns void
language plpgsql security definer set search_path = public as $$
declare s sites%rowtype; pr projects%rowtype;
begin
  perform guard('hr');
  select * into s from sites where id = p_site and company_id = app_cid() for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if p_project is not null then
    select * into pr from projects where id = p_project and company_id = app_cid();
    if not found then raise exception 'NOT_FOUND'; end if;
    if pr.state <> 'active' then raise exception 'PROJECT_CLOSED'; end if;
  end if;
  update sites set project_id = p_project where id = s.id;
end $$;

-- Cost of approved days worked, per month and site. A worker's wage is the one saved in that month's payroll run when there is one,
-- otherwise the current wage. Overtime pays wage / 8 x the overtime factor per hour, the same rule payroll uses.
create function labor_cost(p_from date, p_to date) returns table (mth date, site_id int, days int, workers int, overtime numeric, base numeric, overtime_pay numeric, no_wage_days int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform guard('hr','finance');
  return query
  with r as (
    select a.employee_id, a.site_id, a.overtime, date_trunc('month', a.work_date)::date m, coalesce(l.daily_wage, w.daily_wage) wage, coalesce(l.overtime_mult, pay_overtime_mult()) mult
    from attendance a
    left join payroll_runs pr on pr.company_id = a.company_id and pr.month = date_trunc('month', a.work_date)::date
    left join payroll_lines l on l.run_id = pr.id and l.employee_id = a.employee_id
    left join wages w on w.employee_id = a.employee_id
    where a.company_id = app_cid() and a.state = 'approved' and a.status = 'present' and a.work_date between p_from and p_to)
  select r.m, r.site_id, count(*)::int, count(distinct r.employee_id)::int, sum(r.overtime),
         sum(coalesce(r.wage, 0))::numeric, round(sum(coalesce(r.wage, 0) * r.overtime / 8 * r.mult), 2), (count(*) filter (where r.wage is null))::int
  from r group by r.m, r.site_id order by r.m, r.site_id;
end $$;

-- the same, for the sites of one project, inside the project's dates
create function project_cost(p_project int) returns table (mth date, site_id int, days int, workers int, overtime numeric, base numeric, overtime_pay numeric, no_wage_days int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare pr projects%rowtype;
begin
  perform guard('hr','finance');
  select * into pr from projects where id = p_project and company_id = app_cid();
  if not found then raise exception 'NOT_FOUND'; end if;
  return query
    select c.mth, c.site_id, c.days, c.workers, c.overtime, c.base, c.overtime_pay, c.no_wage_days
    from labor_cost(pr.starts_on, least(coalesce(pr.ends_on, current_date), current_date)) c
    join sites s on s.id = c.site_id and s.project_id = pr.id;
end $$;

-- What a project costs besides labor: purchases (counted when received), petty-cash expenses (counted when posted),
-- and purchases approved but not yet received (shown apart as committed, never added to what is spent).
create function project_other_cost(p_project int) returns table (mth date, source text, n int, amount numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform guard('hr','finance');
  if not exists (select 1 from projects where id = p_project and company_id = app_cid()) then raise exception 'NOT_FOUND'; end if;
  return query
    select date_trunc('month', o.received_at)::date, 'purchase'::text, count(*)::int, sum(o.total)
      from purchase_orders o where o.company_id = app_cid() and o.project_id = p_project and o.state = 'received' group by 1
    union all
    select date_trunc('month', o.decided_at)::date, 'committed'::text, count(*)::int, sum(o.total)
      from purchase_orders o where o.company_id = app_cid() and o.project_id = p_project and o.state = 'approved' group by 1
    union all
    select date_trunc('month', c.entry_date)::date, 'cash'::text, count(*)::int, sum(c.amount)
      from cash_entries c where c.company_id = app_cid() and c.project_id = p_project and c.kind = 'expense' and c.state = 'posted' group by 1
    order by 1, 2;
end $$;

-- everything spent on a project so far: labor + received purchases + posted petty-cash expenses
create function project_spent(p_project int) returns numeric
language plpgsql stable security definer set search_path = public as $$
begin
  perform guard('hr','finance');
  return (select coalesce(sum(c.base + c.overtime_pay), 0) from project_cost(p_project) c)
       + (select coalesce(sum(o.amount), 0) from project_other_cost(p_project) o where o.source in ('purchase','cash'));
end $$;

-- paid leave is pay without a site, so it cannot be put on a project
create function labor_leave_cost(p_month date) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; v numeric; rid int;
begin
  perform guard('hr','finance');
  select id into rid from payroll_runs where company_id = app_cid() and month = m;
  if rid is not null then
    select coalesce(sum(paid_leave_days * daily_wage), 0) into v from payroll_lines where run_id = rid;
  else
    select coalesce(sum(c.paid_leave * coalesce(c.wage, 0)), 0) into v from payroll_calc(m) c;
  end if;
  return v;
end $$;

-- a month's cost against what payroll says: allocated to sites + paid leave should equal gross pay (base + overtime)
create function labor_reconcile(p_month date) returns table (allocated numeric, leave_pay numeric, payroll_gross numeric)
language plpgsql stable security definer set search_path = public as $$
declare m date := date_trunc('month', p_month)::date; rid int;
begin
  perform guard('hr','finance');
  select id into rid from payroll_runs where company_id = app_cid() and month = m;
  return query select
    (select coalesce(sum(c.base + c.overtime_pay), 0) from labor_cost(m, (m + interval '1 month - 1 day')::date) c),
    labor_leave_cost(m),
    case when rid is not null then (select coalesce(sum(l.base + l.overtime_pay), 0) from payroll_lines l where l.run_id = rid)
         else (select coalesce(sum(coalesce(c.wage, 0) * (c.present + c.paid_leave) + round(c.overtime * coalesce(c.wage, 0) / 8 * pay_overtime_mult(), 2)), 0) from payroll_calc(m) c) end;
end $$;

-- ============ alerts ============
-- What needs a look today. One row per kind (and per site or project where that matters). severity: block = stops something, follow = needs follow-up, info = good to know.
create function alert_list() returns table (code text, severity text, n int, ref int, extra text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare r text := app_role(); prev date; mstart date := date_trunc('month', current_date)::date; pm date := (date_trunc('month', current_date) - interval '1 month')::date;
begin
  if app_uid() is null or r not in ('hr','finance') then return; end if;
  prev := current_date - 1;
  while extract(dow from prev) = 5 loop prev := prev - 1; end loop;           -- Friday is the weekly day off

  if r = 'hr' then
    -- workers assigned to a site on the last working day with no attendance record at all
    return query select 'ATT_MISSING'::text, 'follow'::text, count(*)::int, a.site_id, prev::text
      from assignments a where a.company_id = app_cid() and a.during @> prev
        and not exists (select 1 from attendance t where t.employee_id = a.employee_id and t.work_date = prev and t.state in ('submitted','approved'))
      group by a.site_id;
    return query select 'ATT_WAITING'::text, 'follow'::text, count(*)::int, null::int, min(a.work_date)::text
      from attendance a where a.company_id = app_cid() and a.state = 'submitted' and a.work_date < current_date having count(*) > 0;
    if extract(day from current_date) >= 2 and not exists (select 1 from payroll_runs x where x.company_id = app_cid() and x.month = pm)
       and exists (select 1 from attendance a where a.company_id = app_cid() and a.state = 'approved' and a.work_date between pm and mstart - 1) then
      return query select 'PAYROLL_MISSING'::text, 'follow'::text, 1, null::int, to_char(pm, 'YYYY-MM');
    end if;
    return query select 'SITE_NO_PROJECT'::text, 'info'::text, count(*)::int, s.id, s.name_ar
      from sites s join attendance a on a.site_id = s.id and a.state = 'approved' and a.status = 'present' and a.work_date >= pm
      where s.company_id = app_cid() and s.project_id is null group by s.id, s.name_ar;
  end if;

  return query select 'REQ_STALE'::text, 'follow'::text, count(*)::int, null::int, min(q.created_at)::date::text
    from requests q where q.company_id = app_cid() and q.state = 'pending' and q.created_at < now() - interval '3 days' having count(*) > 0;
  return query select 'NO_WAGE'::text, 'block'::text, count(*)::int, null::int, null::text
    from employees e where e.company_id = app_cid() and e.status <> 'ended' and not exists (select 1 from wages w where w.employee_id = e.id) having count(*) > 0;
  return query select case when k.spent >= p.budget then 'BUDGET_OVER' else 'BUDGET_NEAR' end, case when k.spent >= p.budget then 'block' else 'follow' end,
      round(k.spent / p.budget * 100)::int, p.id, p.code
    from projects p cross join lateral (select project_spent(p.id) spent) k
    where p.company_id = app_cid() and p.state = 'active' and k.spent >= p.budget * 0.8;
  return query select case x.state when 'draft' then 'PAYROLL_APPROVE' else 'PAYROLL_PAY' end, 'follow'::text, 1, x.id, to_char(x.month, 'YYYY-MM')
    from payroll_runs x where x.company_id = app_cid() and ((x.state = 'draft' and x.month < mstart) or x.state = 'approved');
  if r = 'finance' then
    return query select 'PO_APPROVE'::text, 'follow'::text, count(*)::int, null::int, min(o.created_at)::date::text
      from purchase_orders o where o.company_id = app_cid() and o.state = 'submitted' having count(*) > 0;
    return query select 'CASH_LOW'::text, 'follow'::text, 1, null::int, cash_balance()::text
      where exists (select 1 from cash_entries c where c.company_id = app_cid()) and cash_balance() < 500;
  end if;
  if r = 'finance' then
    return query select 'SEP_APPROVE'::text, 'follow'::text, count(*)::int, null::int, min(x.created_at)::date::text
      from separations x where x.company_id = app_cid() and x.state = 'requested' having count(*) > 0;
  end if;
  if r = 'hr' then
    return query select 'SEP_DUE'::text, 'follow'::text, count(*)::int, null::int, min(x.last_day)::text
      from separations x where x.company_id = app_cid() and x.state = 'approved' and x.last_day <= current_date having count(*) > 0;
    return query select 'CONTRACT_ENDING'::text, 'follow'::text, count(*)::int, null::int, min(upper(c.during) - 1)::text
      from contracts c join employees e on e.id = c.employee_id
      where c.company_id = app_cid() and e.status <> 'ended' and not upper_inf(c.during) and c.during @> current_date and upper(c.during) - 1 <= current_date + 30 having count(*) > 0;
    return query select 'NO_CONTRACT'::text, 'info'::text, count(*)::int, null::int, null::text
      from employees e where e.company_id = app_cid() and e.status <> 'ended' and not exists (select 1 from contracts c where c.employee_id = e.id and c.during @> current_date) having count(*) > 0;
    return query select 'LETTER_OLD'::text, 'follow'::text, count(*)::int, null::int, min(l.letter_date)::text
      from letters l where l.company_id = app_cid() and l.state = 'open' and l.letter_date < current_date - 14 having count(*) > 0;
  end if;
end $$;

-- ============ importing workers and wages from a file ============
-- The file is read by the app and staged here as plain rows; the database checks every row and applies the whole batch or nothing.
-- New workers can only enter through this door (and the seed): there is no screen that inserts into employees directly.
create table import_batches (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  created_by int not null references users, created_at timestamptz not null default now(),
  file_name text not null,
  rows jsonb not null,
  state text not null default 'staged',
  applied_at timestamptz, result jsonb,
  constraint import_batches_state_check check (state in ('staged','applied','discarded')),
  constraint import_batches_name_check check (length(file_name) <= 200),
  foreign key (company_id, tenant_id) references companies (id, tenant_id)
);
alter table import_batches enable row level security;
create policy p_import on import_batches for select using (company_id = app_cid() and app_role() = 'hr');
grant select (id, tenant_id, company_id, created_by, created_at, file_name, state, applied_at, result) on import_batches to app_user;
create trigger audit_employees after insert or update on employees for each row execute function audit();

create function import_stage(p_file text, p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare t int; id int;
begin
  perform guard('hr');
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'FILE_BAD'; end if;
  if jsonb_array_length(p_rows) = 0 then raise exception 'IMPORT_EMPTY'; end if;
  if jsonb_array_length(p_rows) > 2000 then raise exception 'TOO_MANY_ROWS'; end if;
  if exists (select 1 from jsonb_array_elements(p_rows) e where jsonb_typeof(e) <> 'object') then raise exception 'FILE_BAD'; end if;
  select tenant_id into t from companies where companies.id = app_cid();
  delete from import_batches where company_id = app_cid() and created_by = app_uid() and state = 'staged';      -- a person has one open batch at a time
  insert into import_batches (tenant_id, company_id, created_by, file_name, rows) values (t, app_cid(), app_uid(), left(coalesce(p_file, ''), 200), p_rows) returning import_batches.id into id;
  return id;
end $$;

-- What the batch would do, row by row. problem stops the batch; warning is only for information.
create function import_check(p_batch int) returns table (row_no int, code text, name_ar text, name_en text, job_ar text, job_en text, site_id int, site_name text, wage numeric, start_on date, action text, problem text, warning text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare b import_batches%rowtype; r record; v jsonb; e employees%rowtype; ex boolean; dupes text[]; w text; s text; cur int;
begin
  perform guard('hr');
  select * into b from import_batches where import_batches.id = p_batch and company_id = app_cid();
  if not found then raise exception 'NOT_FOUND'; end if;
  dupes := array(select upper(btrim(x->>'code')) from jsonb_array_elements(b.rows) x where btrim(coalesce(x->>'code', '')) <> '' group by 1 having count(*) > 1);
  for r in select x.value val, x.ordinality ord from jsonb_array_elements(b.rows) with ordinality x loop
    v := r.val;
    row_no := case when coalesce(v->>'row', '') ~ '^\d{1,6}$' then (v->>'row')::int else r.ord::int end;
    code := upper(btrim(coalesce(v->>'code', ''))); name_ar := btrim(coalesce(v->>'name_ar', '')); name_en := btrim(coalesce(v->>'name_en', ''));
    job_ar := btrim(coalesce(v->>'job_ar', '')); job_en := btrim(coalesce(v->>'job_en', '')); site_name := btrim(coalesce(v->>'site', ''));
    site_id := null; wage := null; start_on := null; action := null; problem := null; warning := null;
    select * into e from employees emp where emp.company_id = app_cid() and emp.code = import_check.code;
    ex := found;
    if code = '' then problem := 'CODE_MISSING';
    elsif code !~ '^[A-Z0-9-]{2,20}$' then problem := 'CODE_BAD';
    elsif code = any(dupes) then problem := 'CODE_DUP';
    elsif ex and e.status = 'ended' then problem := 'ENDED';
    elsif greatest(length(name_ar), length(name_en), length(job_ar), length(job_en), length(site_name)) > 120 then problem := 'TEXT_LONG';
    elsif not ex and length(name_ar) < 2 then problem := 'NAME_MISSING';
    elsif not ex and job_ar = '' then problem := 'JOB_MISSING';
    end if;
    if problem is null and site_name <> '' then
      select st.id into site_id from sites st where st.company_id = app_cid() and (lower(st.name_ar) = lower(site_name) or lower(st.name_en) = lower(site_name)) order by st.id limit 1;
      if site_id is null then problem := 'SITE_UNKNOWN'; end if;
    end if;
    w := replace(btrim(coalesce(v->>'wage', '')), ',', '.');
    if problem is null and w <> '' then
      if w !~ '^\d{1,4}(\.\d{1,2})?$' or w::numeric <= 0 or w::numeric > 2000 then problem := 'WAGE_BAD'; else wage := w::numeric; end if;
    end if;
    s := btrim(coalesce(v->>'start', ''));
    if problem is null and s <> '' then
      if s !~ '^\d{4}-\d{2}-\d{2}$' then problem := 'START_BAD';
      else
        begin start_on := s::date; exception when others then problem := 'START_BAD'; end;
        if problem is null and abs(start_on - current_date) > 31 then problem := 'START_RANGE'; end if;
      end if;
    end if;
    if problem is null then
      if not ex then
        action := 'create';
        if name_en = '' then name_en := name_ar; end if;
        if job_en = '' then job_en := job_ar; end if;
        if site_id is not null and start_on is null then start_on := current_date; end if;
        if wage is null then warning := 'NO_WAGE_YET'; elsif site_id is null then warning := 'NO_SITE'; end if;
        if wage is null and site_id is null then warning := 'NO_WAGE_YET'; end if;
      else
        action := case when (name_ar <> '' and name_ar <> e.name_ar) or (name_en <> '' and name_en <> e.name_en) or (job_ar <> '' and job_ar <> e.job_ar) or (job_en <> '' and job_en <> e.job_en)
                         or (wage is not null and wage is distinct from (select wg.daily_wage from wages wg where wg.employee_id = e.id)) then 'update' else 'same' end;
        if site_id is not null then
          select a.site_id into cur from assignments a where a.employee_id = e.id and a.during @> current_date;
          if cur is distinct from site_id then warning := 'SITE_NOT_MOVED'; end if;
        end if;
        start_on := null;
      end if;
    end if;
    return next;
  end loop;
end $$;

create function import_apply(p_batch int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b import_batches%rowtype; c record; id int; n_create int := 0; n_update int := 0; n_same int := 0; res jsonb;
begin
  perform guard('hr');
  select * into b from import_batches where import_batches.id = p_batch and company_id = app_cid() for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if b.state <> 'staged' then raise exception 'ALREADY_APPLIED'; end if;
  if exists (select 1 from import_check(p_batch) k where k.problem is not null) then raise exception 'IMPORT_HAS_ERRORS'; end if;
  for c in select * from import_check(p_batch) loop
    if c.action = 'create' then
      insert into employees (tenant_id, company_id, code, name_ar, name_en, job_ar, job_en, hired_on) values (b.tenant_id, b.company_id, c.code, c.name_ar, c.name_en, c.job_ar, c.job_en, coalesce(c.start_on, current_date)) returning employees.id into id;
      if c.wage is not null then insert into wages (tenant_id, company_id, employee_id, daily_wage) values (b.tenant_id, b.company_id, id, c.wage); end if;
      if c.site_id is not null then insert into assignments (tenant_id, company_id, employee_id, site_id, during) values (b.tenant_id, b.company_id, id, c.site_id, daterange(c.start_on, null)); end if;
      n_create := n_create + 1;
    elsif c.action = 'update' then
      update employees set name_ar = coalesce(nullif(c.name_ar, ''), employees.name_ar), name_en = coalesce(nullif(c.name_en, ''), employees.name_en),
             job_ar = coalesce(nullif(c.job_ar, ''), employees.job_ar), job_en = coalesce(nullif(c.job_en, ''), employees.job_en)
       where employees.company_id = b.company_id and employees.code = c.code returning employees.id into id;
      if c.wage is not null then
        insert into wages (tenant_id, company_id, employee_id, daily_wage) values (b.tenant_id, b.company_id, id, c.wage)
          on conflict (employee_id) do update set daily_wage = excluded.daily_wage;
      end if;
      n_update := n_update + 1;
    else n_same := n_same + 1;
    end if;
  end loop;
  res := jsonb_build_object('created', n_create, 'updated', n_update, 'same', n_same);
  update import_batches set state = 'applied', applied_at = now(), result = res where import_batches.id = b.id;
  insert into audit_log (tenant_id, company_id, user_id, table_name, row_id, action, after) values (b.tenant_id, b.company_id, app_uid(), 'import_batches', b.id, 'apply', res || jsonb_build_object('file', b.file_name));
  return res;
end $$;

create function import_discard(p_batch int) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform guard('hr');
  update import_batches set state = 'discarded' where import_batches.id = p_batch and company_id = app_cid() and state = 'staged';
  if not found then raise exception 'NOT_FOUND'; end if;
end $$;


-- ============ housing, vehicles, petty cash, purchasing, correspondence ============
-- Same rules as everything else: everything is readable only by HR and finance of the company, and every write goes through a function that checks who is asking.

-- ---- housing ----
create table housing_units (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  code text not null, name_ar text not null, name_en text not null,
  capacity int not null, monthly_rent numeric(10,2),
  created_by int references users, created_at timestamptz not null default now(),
  constraint housing_units_code_check check (code ~ '^[A-Z0-9-]{2,12}$'),
  constraint housing_units_name_check check (length(btrim(name_ar)) between 2 and 120 and length(btrim(name_en)) between 2 and 120),
  constraint housing_units_capacity_check check (capacity between 1 and 200),
  constraint housing_units_rent_check check (monthly_rent is null or (monthly_rent >= 0 and monthly_rent <= 1000000)),
  constraint housing_units_code_unique unique (company_id, code),
  unique (id, company_id, tenant_id),
  foreign key (company_id, tenant_id) references companies (id, tenant_id)
);
create table housing_stays (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  employee_id int not null, unit_id int not null,
  during daterange not null,                        -- the day he leaves is not counted as a night
  created_by int references users, created_at timestamptz not null default now(),
  constraint housing_stays_during_check check (not isempty(during) and lower(during) is not null),
  constraint housing_one_place exclude using gist (employee_id with =, during with &&),
  foreign key (employee_id, company_id, tenant_id) references employees (id, company_id, tenant_id),
  foreign key (unit_id, company_id, tenant_id) references housing_units (id, company_id, tenant_id)
);
create trigger audit_housing_units after insert or update on housing_units for each row execute function audit();
create trigger audit_housing_stays after insert or update on housing_stays for each row execute function audit();

-- ---- vehicles ----
create table vehicles (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  plate text not null, name_ar text not null, name_en text not null,
  kind text not null, status text not null default 'active',
  driver_id int, site_id int,
  created_by int references users, created_at timestamptz not null default now(),
  constraint vehicles_plate_check check (length(plate) between 3 and 15),
  constraint vehicles_name_check check (length(btrim(name_ar)) between 2 and 120 and length(btrim(name_en)) between 2 and 120),
  constraint vehicles_kind_check check (kind in ('car','pickup','truck','bus','equipment')),
  constraint vehicles_status_check check (status in ('active','maintenance','retired')),
  constraint vehicles_plate_unique unique (company_id, plate),
  unique (id, company_id, tenant_id),
  foreign key (company_id, tenant_id) references companies (id, tenant_id),
  foreign key (driver_id, company_id, tenant_id) references employees (id, company_id, tenant_id),
  foreign key (site_id, company_id, tenant_id) references sites (id, company_id, tenant_id)
);
create table vehicle_logs (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  vehicle_id int not null, log_date date not null,
  kind text not null, amount numeric(10,2) not null default 0, odometer int, note text not null default '',
  created_by int references users, created_at timestamptz not null default now(),
  constraint vehicle_logs_kind_check check (kind in ('fuel','maintenance','fine','other')),
  constraint vehicle_logs_amount_check check (amount >= 0 and amount <= 1000000),
  constraint vehicle_logs_odometer_check check (odometer is null or (odometer >= 0 and odometer <= 5000000)),
  constraint vehicle_logs_note_check check (length(note) <= 300),
  foreign key (vehicle_id, company_id, tenant_id) references vehicles (id, company_id, tenant_id)
);
create trigger audit_vehicles after insert or update on vehicles for each row execute function audit();
create trigger audit_vehicle_logs after insert on vehicle_logs for each row execute function audit();

-- ---- petty cash ----
create table cash_entries (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  entry_date date not null, kind text not null, amount numeric(10,2) not null,
  category text not null, note text not null default '', project_id int,
  state text not null default 'posted', void_reason text, voided_by int references users,
  created_by int references users, created_at timestamptz not null default now(),
  constraint cash_entries_kind_check check (kind in ('topup','expense')),
  constraint cash_entries_amount_check check (amount > 0 and amount <= 1000000),
  constraint cash_entries_category_check check (category in ('topup','fuel','food','tools','transport','housing','other')),
  constraint cash_entries_note_check check (length(note) <= 300),
  constraint cash_entries_state_check check (state in ('posted','voided')),
  unique (id, company_id, tenant_id),
  foreign key (company_id, tenant_id) references companies (id, tenant_id),
  foreign key (project_id, company_id, tenant_id) references projects (id, company_id, tenant_id)
);
create trigger audit_cash_entries after insert or update on cash_entries for each row execute function audit();

-- ---- purchasing ----
create table purchase_orders (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  code text not null, supplier text not null, project_id int, note text not null default '',
  total numeric(14,2) not null, state text not null default 'submitted',
  created_by int not null references users, created_at timestamptz not null default now(),
  decided_by int references users, decided_at timestamptz, decision_note text,
  received_by int references users, received_at timestamptz,
  constraint purchase_orders_supplier_check check (length(btrim(supplier)) between 2 and 120),
  constraint purchase_orders_note_check check (length(note) <= 300),
  constraint purchase_orders_total_check check (total >= 0 and total <= 100000000),
  constraint purchase_orders_state_check check (state in ('submitted','approved','rejected','received','cancelled')),
  constraint purchase_orders_code_unique unique (company_id, code),
  unique (id, company_id, tenant_id),
  foreign key (company_id, tenant_id) references companies (id, tenant_id),
  foreign key (project_id, company_id, tenant_id) references projects (id, company_id, tenant_id)
);
create table purchase_items (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  po_id int not null, item text not null, qty numeric(10,2) not null, unit_price numeric(12,2) not null,
  constraint purchase_items_item_check check (length(btrim(item)) between 2 and 120),
  constraint purchase_items_qty_check check (qty > 0 and qty <= 1000000),
  constraint purchase_items_price_check check (unit_price >= 0 and unit_price <= 10000000),
  foreign key (po_id, company_id, tenant_id) references purchase_orders (id, company_id, tenant_id)
);
create trigger audit_purchase_orders after insert or update on purchase_orders for each row execute function audit();

-- ---- correspondence ----
create table letters (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  ref text not null, direction text not null, letter_date date not null,
  party text not null, subject text not null, note text not null default '', project_id int,
  state text not null default 'open', closed_at timestamptz,
  created_by int references users, created_at timestamptz not null default now(),
  constraint letters_direction_check check (direction in ('in','out')),
  constraint letters_party_check check (length(btrim(party)) between 2 and 120),
  constraint letters_subject_check check (length(btrim(subject)) between 2 and 200),
  constraint letters_note_check check (length(note) <= 500),
  constraint letters_state_check check (state in ('open','done')),
  constraint letters_ref_unique unique (company_id, ref),
  foreign key (company_id, tenant_id) references companies (id, tenant_id),
  foreign key (project_id, company_id, tenant_id) references projects (id, company_id, tenant_id)
);
create trigger audit_letters after insert or update on letters for each row execute function audit();

-- ---- who can read: HR and finance of the company, nobody else ----
alter table housing_units enable row level security; alter table housing_stays enable row level security;
alter table vehicles enable row level security; alter table vehicle_logs enable row level security;
alter table cash_entries enable row level security; alter table purchase_orders enable row level security;
alter table purchase_items enable row level security; alter table letters enable row level security;
create policy p_housing_units on housing_units for select using (company_id = app_cid() and app_role() in ('hr','finance'));
create policy p_housing_stays on housing_stays for select using (company_id = app_cid() and app_role() in ('hr','finance'));
create policy p_vehicles on vehicles for select using (company_id = app_cid() and app_role() in ('hr','finance'));
create policy p_vehicle_logs on vehicle_logs for select using (company_id = app_cid() and app_role() in ('hr','finance'));
create policy p_cash on cash_entries for select using (company_id = app_cid() and app_role() in ('hr','finance'));
create policy p_po on purchase_orders for select using (company_id = app_cid() and app_role() in ('hr','finance'));
create policy p_po_items on purchase_items for select using (company_id = app_cid() and app_role() in ('hr','finance'));
create policy p_letters on letters for select using (company_id = app_cid() and app_role() in ('hr','finance'));
grant select on housing_units, housing_stays, vehicles, vehicle_logs, cash_entries, purchase_orders, purchase_items, letters to app_user;

-- a small helper for every function below: the tenant of the signed-in company
create function my_tenant() returns int language sql stable security definer set search_path = public as
  $$ select tenant_id from companies where id = app_cid() $$;
create function must_be(variadic roles text[]) returns void language plpgsql stable as $$
begin if app_uid() is null or app_role() is null or app_role() <> all (roles) then raise exception 'NOT_ALLOWED'; end if; end $$;
-- "this date is close to today": the same 31-day rule as moving a worker
create function near_today(p_date date, p_days int) returns void language plpgsql stable as $$
begin if p_date is null or abs(p_date - current_date) > p_days then raise exception 'DATE_RANGE'; end if; end $$;

-- ---- housing functions ----
create function add_housing_unit(p_code text, p_name_ar text, p_name_en text, p_capacity int, p_rent numeric) returns int
language plpgsql security definer set search_path = public as $$
declare id int;
begin
  perform guard('hr');
  insert into housing_units (tenant_id, company_id, code, name_ar, name_en, capacity, monthly_rent, created_by)
    values (my_tenant(), app_cid(), upper(btrim(p_code)), btrim(p_name_ar), btrim(p_name_en), p_capacity, p_rent, app_uid()) returning housing_units.id into id;
  return id;
end $$;

create function house_worker(p_employee int, p_unit int, p_from date) returns int
language plpgsql security definer set search_path = public as $$
declare u housing_units%rowtype; e employees%rowtype; id int;
begin
  perform guard('hr'); perform near_today(p_from, 31);
  select * into e from employees where employees.id = p_employee and company_id = app_cid();
  if not found then raise exception 'NOT_FOUND'; end if;
  if e.status = 'ended' then raise exception 'WORKER_ENDED'; end if;
  select * into u from housing_units where housing_units.id = p_unit and company_id = app_cid() for update;     -- the lock keeps two people from taking the last bed together
  if not found then raise exception 'NOT_FOUND'; end if;
  if exists (select 1 from housing_stays s where s.employee_id = e.id and s.during && daterange(p_from, null)) then raise exception 'ALREADY_HOUSED'; end if;
  if (select count(*) from housing_stays s where s.unit_id = u.id and s.during @> p_from) >= u.capacity then raise exception 'UNIT_FULL'; end if;
  insert into housing_stays (tenant_id, company_id, employee_id, unit_id, during, created_by)
    values (u.tenant_id, u.company_id, e.id, u.id, daterange(p_from, null), app_uid()) returning housing_stays.id into id;
  return id;
end $$;

create function end_stay(p_stay int, p_on date) returns void
language plpgsql security definer set search_path = public as $$
declare s housing_stays%rowtype;
begin
  perform guard('hr'); perform near_today(p_on, 31);
  select * into s from housing_stays where housing_stays.id = p_stay and company_id = app_cid() for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if not upper_inf(s.during) then raise exception 'STAY_ENDED'; end if;
  if p_on <= lower(s.during) then raise exception 'DATE_RANGE'; end if;
  update housing_stays set during = daterange(lower(s.during), p_on) where housing_stays.id = s.id;
end $$;

-- ---- vehicle functions ----
create function add_vehicle(p_plate text, p_name_ar text, p_name_en text, p_kind text, p_driver int, p_site int) returns int
language plpgsql security definer set search_path = public as $$
declare id int;
begin
  perform guard('hr');
  insert into vehicles (tenant_id, company_id, plate, name_ar, name_en, kind, driver_id, site_id, created_by)
    values (my_tenant(), app_cid(), upper(btrim(p_plate)), btrim(p_name_ar), btrim(p_name_en), p_kind, p_driver, p_site, app_uid()) returning vehicles.id into id;
  return id;
end $$;

create function set_vehicle(p_id int, p_status text, p_driver int, p_site int) returns void
language plpgsql security definer set search_path = public as $$
declare v vehicles%rowtype;
begin
  perform guard('hr');
  select * into v from vehicles where vehicles.id = p_id and company_id = app_cid() for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v.status = 'retired' then raise exception 'VEHICLE_RETIRED'; end if;
  update vehicles set status = p_status, driver_id = p_driver, site_id = p_site where vehicles.id = v.id;
end $$;

create function log_vehicle(p_vehicle int, p_date date, p_kind text, p_amount numeric, p_odometer int, p_note text) returns int
language plpgsql security definer set search_path = public as $$
declare v vehicles%rowtype; id int; lo int; hi int;
begin
  perform guard('hr');
  select * into v from vehicles where vehicles.id = p_vehicle and company_id = app_cid() for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v.status = 'retired' then raise exception 'VEHICLE_RETIRED'; end if;
  if p_date is null or p_date > current_date or p_date < current_date - 90 then raise exception 'DATE_RANGE'; end if;
  if p_odometer is not null then                       -- the odometer only goes up as time goes on
    select max(l.odometer) into lo from vehicle_logs l where l.vehicle_id = v.id and l.log_date <= p_date;
    select min(l.odometer) into hi from vehicle_logs l where l.vehicle_id = v.id and l.log_date > p_date;
    if p_odometer < coalesce(lo, 0) or p_odometer > coalesce(hi, 2147483647) then raise exception 'ODOMETER_BACK'; end if;
  end if;
  insert into vehicle_logs (tenant_id, company_id, vehicle_id, log_date, kind, amount, odometer, note, created_by)
    values (v.tenant_id, v.company_id, v.id, p_date, p_kind, coalesce(p_amount, 0), p_odometer, btrim(coalesce(p_note, '')), app_uid()) returning vehicle_logs.id into id;
  return id;
end $$;

-- ---- petty cash ----
create function cash_balance() returns numeric language sql stable security definer set search_path = public as
  $$ select coalesce(sum(case kind when 'topup' then amount else -amount end), 0) from cash_entries
      where company_id = app_cid() and state = 'posted' and app_role() in ('hr','finance') $$;

create function cash_add(p_kind text, p_amount numeric, p_category text, p_note text, p_date date, p_project int) returns int
language plpgsql security definer set search_path = public as $$
declare id int; cat text := case when p_kind = 'topup' then 'topup' else p_category end;
begin
  perform guard('finance'); perform near_today(p_date, 60);
  if p_date > current_date then raise exception 'DATE_RANGE'; end if;
  if p_kind = 'expense' and cat = 'topup' then raise exception 'cash_entries_category_check'; end if;
  perform 1 from companies where companies.id = app_cid() for update;                 -- one writer at a time, so the balance check cannot be raced
  if p_kind = 'expense' and cash_balance() < p_amount then raise exception 'CASH_LOW'; end if;
  insert into cash_entries (tenant_id, company_id, entry_date, kind, amount, category, note, project_id, created_by)
    values (my_tenant(), app_cid(), p_date, p_kind, p_amount, cat, btrim(coalesce(p_note, '')), p_project, app_uid()) returning cash_entries.id into id;
  return id;
end $$;

create function cash_void(p_id int, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare c cash_entries%rowtype;
begin
  perform guard('finance');
  perform 1 from companies where companies.id = app_cid() for update;
  select * into c from cash_entries where cash_entries.id = p_id and company_id = app_cid() for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if c.state <> 'posted' then raise exception 'ALREADY_VOIDED'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'REASON_NEEDED'; end if;
  if c.kind = 'topup' and cash_balance() - c.amount < 0 then raise exception 'CASH_LOW'; end if;
  update cash_entries set state = 'voided', void_reason = btrim(p_reason), voided_by = app_uid() where cash_entries.id = c.id;
end $$;

-- ---- purchasing ----
create function next_ref(p_table text, p_prefix text) returns text
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform pg_advisory_xact_lock(7001, app_cid());
  if p_table = 'purchase_orders' then
    select coalesce(max(substring(code from '\d+$')::int), 0) + 1 into n from purchase_orders where company_id = app_cid() and code like p_prefix || '%';
  else
    select coalesce(max(substring(ref from '\d+$')::int), 0) + 1 into n from letters where company_id = app_cid() and ref like p_prefix || '%';
  end if;
  return p_prefix || lpad(n::text, 4, '0');
end $$;

create function create_po(p_supplier text, p_project int, p_note text, p_items jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare id int; it jsonb; tot numeric := 0; code text; pr projects%rowtype; q numeric; pz numeric;
begin
  perform guard('hr');
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 30 then raise exception 'ITEMS_BAD'; end if;
  if p_project is not null then
    select * into pr from projects where projects.id = p_project and company_id = app_cid();
    if not found then raise exception 'NOT_FOUND'; end if;
    if pr.state <> 'active' then raise exception 'PROJECT_CLOSED'; end if;
  end if;
  for it in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(it) <> 'object' or coalesce(it->>'qty', '') !~ '^\d{1,7}(\.\d{1,2})?$' or coalesce(it->>'price', '') !~ '^\d{1,8}(\.\d{1,2})?$' then raise exception 'ITEMS_BAD'; end if;
    tot := tot + (it->>'qty')::numeric * (it->>'price')::numeric;
  end loop;
  code := next_ref('purchase_orders', 'PO-' || to_char(current_date, 'YYYY') || '-');
  insert into purchase_orders (tenant_id, company_id, code, supplier, project_id, note, total, created_by)
    values (my_tenant(), app_cid(), code, btrim(p_supplier), p_project, btrim(coalesce(p_note, '')), round(tot, 2), app_uid()) returning purchase_orders.id into id;
  insert into purchase_items (tenant_id, company_id, po_id, item, qty, unit_price)
    select my_tenant(), app_cid(), id, btrim(x->>'item'), (x->>'qty')::numeric, (x->>'price')::numeric from jsonb_array_elements(p_items) x;
  return id;
end $$;

create function decide_po(p_id int, p_ok boolean, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare o purchase_orders%rowtype;
begin
  perform guard('finance');
  select * into o from purchase_orders where purchase_orders.id = p_id and company_id = app_cid() for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if o.state <> 'submitted' then raise exception 'PO_STATE'; end if;
  if o.created_by = app_uid() then raise exception 'SELF_APPROVE'; end if;
  if not p_ok and length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'REASON_NEEDED'; end if;
  update purchase_orders set state = case when p_ok then 'approved' else 'rejected' end, decided_by = app_uid(), decided_at = now(), decision_note = nullif(btrim(coalesce(p_note, '')), '')
    where purchase_orders.id = o.id;
end $$;

create function receive_po(p_id int) returns void
language plpgsql security definer set search_path = public as $$
declare o purchase_orders%rowtype;
begin
  perform guard('hr');
  select * into o from purchase_orders where purchase_orders.id = p_id and company_id = app_cid() for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if o.state <> 'approved' then raise exception 'PO_STATE'; end if;
  update purchase_orders set state = 'received', received_by = app_uid(), received_at = now() where purchase_orders.id = o.id;
end $$;

create function cancel_po(p_id int) returns void
language plpgsql security definer set search_path = public as $$
declare o purchase_orders%rowtype;
begin
  perform guard('hr');
  select * into o from purchase_orders where purchase_orders.id = p_id and company_id = app_cid() for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if o.state <> 'submitted' then raise exception 'PO_STATE'; end if;
  if o.created_by <> app_uid() then raise exception 'NOT_ALLOWED'; end if;
  update purchase_orders set state = 'cancelled' where purchase_orders.id = o.id;
end $$;

-- ---- correspondence ----
create function add_letter(p_direction text, p_date date, p_party text, p_subject text, p_note text, p_project int) returns int
language plpgsql security definer set search_path = public as $$
declare id int; ref text;
begin
  perform guard('hr');
  if p_direction not in ('in','out') then raise exception 'letters_direction_check'; end if;
  if p_date is null or p_date > current_date or p_date < current_date - 365 then raise exception 'DATE_RANGE'; end if;
  if p_project is not null and not exists (select 1 from projects where projects.id = p_project and company_id = app_cid()) then raise exception 'NOT_FOUND'; end if;
  ref := next_ref('letters', upper(p_direction) || '-' || to_char(p_date, 'YYYY') || '-');
  insert into letters (tenant_id, company_id, ref, direction, letter_date, party, subject, note, project_id, created_by)
    values (my_tenant(), app_cid(), ref, p_direction, p_date, btrim(p_party), btrim(p_subject), btrim(coalesce(p_note, '')), p_project, app_uid()) returning letters.id into id;
  return id;
end $$;

create function set_letter_state(p_id int, p_state text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform guard('hr');
  if p_state not in ('open','done') then raise exception 'letters_state_check'; end if;
  update letters set state = p_state, closed_at = case when p_state = 'done' then now() end where letters.id = p_id and company_id = app_cid();
  if not found then raise exception 'NOT_FOUND'; end if;
end $$;


-- ============ worker life cycle: hiring, contracts, leaving, reviews ============
alter table employees add column hired_on date;
-- workers entering through the file import get a hire date too
create or replace function employees_hired_default() returns trigger language plpgsql as $$
begin if new.hired_on is null then new.hired_on := current_date; end if; return new; end $$;
create trigger employees_hired_default before insert on employees for each row execute function employees_hired_default();

create table contracts (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  employee_id int not null, kind text not null,
  during daterange not null,                           -- the last day of a fixed contract is the day before the upper bound
  created_by int references users, created_at timestamptz not null default now(),
  constraint contracts_kind_check check (kind in ('fixed','open')),
  constraint contracts_during_check check (not isempty(during) and lower(during) is not null),
  constraint contracts_one_at_a_time exclude using gist (employee_id with =, during with &&),
  foreign key (employee_id, company_id, tenant_id) references employees (id, company_id, tenant_id)
);
create table candidates (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  name_ar text not null, name_en text not null, job_ar text not null, job_en text not null,
  source text not null default 'other', expected_wage numeric(8,2), note text not null default '',
  stage text not null default 'applied', employee_id int,
  created_by int references users, created_at timestamptz not null default now(), stage_at timestamptz not null default now(),
  constraint candidates_name_check check (length(btrim(name_ar)) between 2 and 120 and length(btrim(name_en)) between 2 and 120),
  constraint candidates_job_check check (length(btrim(job_ar)) between 2 and 120 and length(btrim(job_en)) between 2 and 120),
  constraint candidates_source_check check (source in ('referral','walk_in','ad','other')),
  constraint candidates_wage_check check (expected_wage is null or (expected_wage > 0 and expected_wage <= 2000)),
  constraint candidates_note_check check (length(note) <= 300),
  constraint candidates_stage_check check (stage in ('applied','interview','offer','hired','rejected')),
  unique (id, company_id, tenant_id),
  foreign key (company_id, tenant_id) references companies (id, tenant_id),
  foreign key (employee_id, company_id, tenant_id) references employees (id, company_id, tenant_id)
);
create table separations (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  employee_id int not null, kind text not null,
  notice_on date not null, last_day date not null, reason text not null default '',
  state text not null default 'requested',
  eos numeric(12,2), advances_due numeric(12,2), years numeric(5,2),
  created_by int references users, created_at timestamptz not null default now(),
  decided_by int references users, decided_at timestamptz, decision_note text, completed_at timestamptz,
  constraint separations_kind_check check (kind in ('resignation','termination','contract_end')),
  constraint separations_dates_check check (last_day >= notice_on),
  constraint separations_reason_check check (length(reason) <= 300),
  constraint separations_state_check check (state in ('requested','approved','rejected','completed','cancelled')),
  foreign key (employee_id, company_id, tenant_id) references employees (id, company_id, tenant_id)
);
create unique index one_open_separation on separations (employee_id) where state in ('requested','approved');
create table reviews (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  employee_id int not null, period text not null,
  quality int not null, punctuality int not null, teamwork int not null, comment text not null default '',
  created_by int references users, created_at timestamptz not null default now(),
  constraint reviews_period_check check (period ~ '^[0-9]{4}-H[12]$'),
  constraint reviews_scores_check check (quality between 1 and 5 and punctuality between 1 and 5 and teamwork between 1 and 5),
  constraint reviews_comment_check check (length(comment) <= 300),
  constraint reviews_one_per_period unique (employee_id, period),
  foreign key (employee_id, company_id, tenant_id) references employees (id, company_id, tenant_id)
);
create trigger audit_contracts after insert or update on contracts for each row execute function audit();
create trigger audit_candidates after insert or update on candidates for each row execute function audit();
create trigger audit_separations after insert or update on separations for each row execute function audit();
create trigger audit_reviews after insert on reviews for each row execute function audit();

alter table contracts enable row level security; alter table candidates enable row level security;
alter table separations enable row level security; alter table reviews enable row level security;
create policy p_contracts on contracts for select using (company_id = app_cid() and app_role() in ('hr','finance'));
create policy p_candidates on candidates for select using (company_id = app_cid() and app_role() = 'hr');
create policy p_separations on separations for select using (company_id = app_cid() and app_role() in ('hr','finance'));
create policy p_reviews on reviews for select using (company_id = app_cid() and app_role() = 'hr');
grant select on contracts, candidates, separations, reviews to app_user;
grant select (hired_on) on employees to app_user;   -- the other columns were granted already; this one is new

-- ---- contracts ----
create function add_contract(p_employee int, p_kind text, p_from date, p_to date) returns int
language plpgsql security definer set search_path = public as $$
declare e employees%rowtype; id int; rng daterange;
begin
  perform guard('hr');
  select * into e from employees where employees.id = p_employee and company_id = app_cid();
  if not found then raise exception 'NOT_FOUND'; end if;
  if e.status = 'ended' then raise exception 'WORKER_ENDED'; end if;
  if p_from is null or p_from < current_date - 3650 or p_from > current_date + 90 then raise exception 'DATE_RANGE'; end if;
  if p_kind = 'fixed' then
    if p_to is null or p_to < p_from or p_to > p_from + 1830 then raise exception 'CONTRACT_DATES'; end if;
    rng := daterange(p_from, p_to + 1);
  elsif p_kind = 'open' then
    if p_to is not null then raise exception 'CONTRACT_DATES'; end if;
    rng := daterange(p_from, null);
  else raise exception 'contracts_kind_check'; end if;
  insert into contracts (tenant_id, company_id, employee_id, kind, during, created_by) values (e.tenant_id, e.company_id, e.id, p_kind, rng, app_uid()) returning contracts.id into id;
  return id;
end $$;

-- ---- hiring ----
create function add_candidate(p_name_ar text, p_name_en text, p_job_ar text, p_job_en text, p_source text, p_wage numeric, p_note text) returns int
language plpgsql security definer set search_path = public as $$
declare id int;
begin
  perform guard('hr');
  insert into candidates (tenant_id, company_id, name_ar, name_en, job_ar, job_en, source, expected_wage, note, created_by)
    values (my_tenant(), app_cid(), btrim(p_name_ar), coalesce(nullif(btrim(p_name_en), ''), btrim(p_name_ar)), btrim(p_job_ar), coalesce(nullif(btrim(p_job_en), ''), btrim(p_job_ar)), p_source, p_wage, btrim(coalesce(p_note, '')), app_uid())
    returning candidates.id into id;
  return id;
end $$;

create function move_candidate(p_id int, p_stage text) returns void
language plpgsql security definer set search_path = public as $$
declare c candidates%rowtype;
begin
  perform guard('hr');
  select * into c from candidates where candidates.id = p_id and company_id = app_cid() for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if c.stage in ('hired','rejected') then raise exception 'CAND_FINAL'; end if;
  if not ((c.stage = 'applied' and p_stage = 'interview') or (c.stage = 'interview' and p_stage = 'offer') or p_stage = 'rejected') then raise exception 'CAND_STEP'; end if;
  update candidates set stage = p_stage, stage_at = now() where candidates.id = c.id;
end $$;

-- the one door through which a candidate becomes a worker: worker, wage, site and contract are made together or not at all
create function hire_candidate(p_id int, p_code text, p_site int, p_wage numeric, p_start date, p_kind text, p_to date) returns int
language plpgsql security definer set search_path = public as $$
declare c candidates%rowtype; emp int; code text := upper(btrim(coalesce(p_code, '')));
begin
  perform guard('hr'); perform near_today(p_start, 31);
  select * into c from candidates where candidates.id = p_id and company_id = app_cid() for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if c.stage <> 'offer' then raise exception 'CAND_NOT_OFFER'; end if;
  if code !~ '^[A-Z0-9-]{2,20}$' then raise exception 'CODE_BAD'; end if;
  if p_wage is null then raise exception 'daily_wage_check'; end if;
  if coalesce(p_kind, 'open') not in ('fixed','open') or (coalesce(p_kind, 'open') = 'fixed' and (p_to is null or p_to < p_start or p_to > p_start + 1830)) or (coalesce(p_kind, 'open') = 'open' and p_to is not null) then raise exception 'CONTRACT_DATES'; end if;
  if p_site is not null and not exists (select 1 from sites where sites.id = p_site and company_id = app_cid()) then raise exception 'NOT_FOUND'; end if;
  insert into employees (tenant_id, company_id, code, name_ar, name_en, job_ar, job_en, hired_on) values (c.tenant_id, c.company_id, code, c.name_ar, c.name_en, c.job_ar, c.job_en, p_start) returning employees.id into emp;
  insert into wages (tenant_id, company_id, employee_id, daily_wage) values (c.tenant_id, c.company_id, emp, p_wage);
  if p_site is not null then insert into assignments (tenant_id, company_id, employee_id, site_id, during) values (c.tenant_id, c.company_id, emp, p_site, daterange(p_start, null)); end if;
  insert into contracts (tenant_id, company_id, employee_id, kind, during, created_by)
    values (c.tenant_id, c.company_id, emp, coalesce(p_kind, 'open'),
            case when coalesce(p_kind, 'open') = 'fixed' then daterange(p_start, p_to + 1) else daterange(p_start, null) end, app_uid());
  update candidates set stage = 'hired', stage_at = now(), employee_id = emp where candidates.id = c.id;
  return emp;
end $$;

-- ---- leaving ----
-- A rough end-of-service estimate in the style of the Saudi labor law (half a month per year for the first five years, a month per year after,
-- reduced for a resignation before ten years). It is an ESTIMATE for the demo: the basic wage is taken as 30 daily wages, and nothing here is legal advice.
create function eos_estimate(p_employee int, p_last date, p_kind text) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare e employees%rowtype; w numeric; yrs numeric; f numeric;
begin
  perform guard('hr', 'finance');
  select * into e from employees where employees.id = p_employee and company_id = app_cid();
  if not found then raise exception 'NOT_FOUND'; end if;
  if e.hired_on is null then raise exception 'NO_HIRE_DATE'; end if;
  select wages.daily_wage into w from wages where wages.employee_id = e.id;
  if w is null then raise exception 'EOS_NO_WAGE'; end if;
  if p_last < e.hired_on then raise exception 'DATE_RANGE'; end if;
  yrs := (p_last - e.hired_on) / 365.25;
  f := case when p_kind = 'resignation' then (case when yrs < 2 then 0 when yrs < 5 then 1.0 / 3 when yrs < 10 then 2.0 / 3 else 1 end) else 1 end;
  return round(w * 30 * (0.5 * least(yrs, 5) + greatest(yrs - 5, 0)) * f, 2);
end $$;

create function advances_due(p_employee int) returns numeric language sql stable security definer set search_path = public as
  $$ select coalesce((select sum(r.amount) from requests r where r.employee_id = p_employee and r.company_id = app_cid() and r.kind = 'advance' and r.state = 'approved'), 0)
          - coalesce((select sum(d.amount) from advance_deductions d join payroll_runs x on x.id = d.run_id join requests r on r.id = d.request_id
                       where r.employee_id = p_employee and r.company_id = app_cid() and x.state in ('approved','paid')), 0) $$;

create function request_separation(p_employee int, p_kind text, p_notice date, p_last date, p_reason text) returns int
language plpgsql security definer set search_path = public as $$
declare e employees%rowtype; id int;
begin
  perform guard('hr');
  select * into e from employees where employees.id = p_employee and company_id = app_cid() for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if e.status = 'ended' then raise exception 'WORKER_ENDED'; end if;
  if p_notice is null or p_notice > current_date or p_notice < current_date - 31 then raise exception 'DATE_RANGE'; end if;
  if p_last is null or p_last < p_notice or p_last > current_date + 180 or p_last < current_date - 31 then raise exception 'DATE_RANGE'; end if;
  if exists (select 1 from separations x where x.employee_id = e.id and x.state in ('requested','approved')) then raise exception 'SEP_OPEN'; end if;
  insert into separations (tenant_id, company_id, employee_id, kind, notice_on, last_day, reason, created_by)
    values (e.tenant_id, e.company_id, e.id, p_kind, p_notice, p_last, btrim(coalesce(p_reason, '')), app_uid()) returning separations.id into id;
  return id;
end $$;

create function decide_separation(p_id int, p_ok boolean, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare x separations%rowtype; est numeric;
begin
  perform guard('finance');
  select * into x from separations where separations.id = p_id and company_id = app_cid() for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if x.state <> 'requested' then raise exception 'SEP_STATE'; end if;
  if not p_ok then
    if length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'REASON_NEEDED'; end if;
    update separations set state = 'rejected', decided_by = app_uid(), decided_at = now(), decision_note = btrim(p_note) where separations.id = x.id;
    return;
  end if;
  est := eos_estimate(x.employee_id, x.last_day, x.kind);       -- snapshot at approval: what was approved is what is shown later
  update separations set state = 'approved', decided_by = app_uid(), decided_at = now(), decision_note = nullif(btrim(coalesce(p_note, '')), ''),
      eos = est, advances_due = advances_due(x.employee_id),
      years = round(((x.last_day - (select hired_on from employees where employees.id = x.employee_id)) / 365.25)::numeric, 2)
    where separations.id = x.id;
end $$;

create function cancel_separation(p_id int) returns void
language plpgsql security definer set search_path = public as $$
declare x separations%rowtype;
begin
  perform guard('hr');
  select * into x from separations where separations.id = p_id and company_id = app_cid() for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if x.state not in ('requested','approved') then raise exception 'SEP_STATE'; end if;
  update separations set state = 'cancelled' where separations.id = x.id;
end $$;

-- on or after the last day: the worker is closed everywhere (site, bed, contract, vehicle, open requests) in one step
create function complete_separation(p_id int) returns void
language plpgsql security definer set search_path = public as $$
declare x separations%rowtype;
begin
  perform guard('hr');
  select * into x from separations where separations.id = p_id and company_id = app_cid() for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if x.state <> 'approved' then raise exception 'SEP_STATE'; end if;
  if x.last_day > current_date then raise exception 'SEP_NOT_YET'; end if;
  delete from assignments where employee_id = x.employee_id and lower(during) > x.last_day;
  update assignments set during = daterange(lower(during), x.last_day + 1) where employee_id = x.employee_id and lower(during) <= x.last_day and (upper_inf(during) or upper(during) > x.last_day + 1);
  delete from housing_stays where employee_id = x.employee_id and lower(during) > x.last_day;
  update housing_stays set during = daterange(lower(during), x.last_day + 1) where employee_id = x.employee_id and lower(during) <= x.last_day and (upper_inf(during) or upper(during) > x.last_day + 1);
  delete from contracts where employee_id = x.employee_id and lower(during) > x.last_day;
  update contracts set during = daterange(lower(during), x.last_day + 1) where employee_id = x.employee_id and lower(during) <= x.last_day and (upper_inf(during) or upper(during) > x.last_day + 1);
  update vehicles set driver_id = null where driver_id = x.employee_id and company_id = x.company_id;
  update requests set state = 'cancelled', note = 'إنهاء خدمة' where employee_id = x.employee_id and state = 'pending';
  update employees set status = 'ended' where employees.id = x.employee_id;
  update separations set state = 'completed', completed_at = now() where separations.id = x.id;
end $$;

-- ---- reviews ----
create function add_review(p_employee int, p_period text, p_quality int, p_punctuality int, p_teamwork int, p_comment text) returns int
language plpgsql security definer set search_path = public as $$
declare e employees%rowtype; id int;
begin
  perform guard('hr');
  select * into e from employees where employees.id = p_employee and company_id = app_cid();
  if not found then raise exception 'NOT_FOUND'; end if;
  if e.status = 'ended' then raise exception 'WORKER_ENDED'; end if;
  if p_period !~ '^[0-9]{4}-H[12]$' or substring(p_period, 1, 4)::int not between extract(year from current_date)::int - 1 and extract(year from current_date)::int then raise exception 'reviews_period_check'; end if;
  insert into reviews (tenant_id, company_id, employee_id, period, quality, punctuality, teamwork, comment, created_by)
    values (e.tenant_id, e.company_id, e.id, p_period, p_quality, p_punctuality, p_teamwork, btrim(coalesce(p_comment, '')), app_uid()) returning reviews.id into id;
  return id;
end $$;

-- ============ audit log viewer (HR only; read only) ============
create function audit_view(p_table text, p_user int, p_from date, p_to date, p_limit int, p_offset int)
returns table (id bigint, at timestamptz, user_name_ar text, user_name_en text, table_name text, row_id int, action text, before jsonb, after jsonb, total bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  perform guard('hr');
  if p_limit is null or p_limit < 1 or p_limit > 100 then p_limit := 50; end if;
  if p_offset is null or p_offset < 0 then p_offset := 0; end if;
  return query
    select a.id, a.at, u.name_ar, u.name_en, a.table_name, a.row_id, a.action, a.before, a.after, count(*) over ()
    from audit_log a left join users u on u.id = a.user_id
    where a.company_id = app_cid()
      and (p_table is null or p_table = '' or a.table_name = p_table)
      and (p_user is null or a.user_id = p_user)
      and (p_from is null or a.at >= p_from::timestamptz)
      and (p_to is null or a.at < (p_to + 1)::timestamptz)
    order by a.at desc, a.id desc limit p_limit offset p_offset;
end $$;
create function audit_filters() returns table (kind text, value text, label_ar text, label_en text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform guard('hr');
  return query
    select 'table', t.table_name, t.table_name, t.table_name from (select distinct a.table_name from audit_log a where a.company_id = app_cid()) t
    union all
    select 'user', u.id::text, u.name_ar, u.name_en from users u join memberships m on m.user_id = u.id where m.company_id = app_cid();
end $$;
grant execute on function audit_view(text, int, date, date, int, int), audit_filters() to app_user;

-- ============ button-level permissions ============
-- A customer's HR manager can switch OFF a named action for a role. Switching off only takes away: the built-in rule
-- (which role may do what) always applies first, so nothing can be granted that the functions do not already allow.
create table permission_catalog (
  action text primary key,            -- the name of the database function that does the work
  role text not null check (role in ('hr','finance')),
  area text not null
);
insert into permission_catalog (action, role, area) values
  ('set_wage','hr','payroll'),('payroll_build','hr','payroll'),('payroll_discard','hr','payroll'),
  ('payroll_approve','finance','payroll'),('payroll_pay','finance','payroll'),('payroll_reopen','finance','payroll'),
  ('create_project','hr','projects'),('update_project','hr','projects'),('set_project_state','hr','projects'),('link_site','hr','projects'),
  ('import_stage','hr','workers'),('import_apply','hr','workers'),
  ('add_housing_unit','hr','housing'),('house_worker','hr','housing'),('end_stay','hr','housing'),
  ('add_vehicle','hr','vehicles'),('set_vehicle','hr','vehicles'),('log_vehicle','hr','vehicles'),
  ('cash_add','finance','cash'),('cash_void','finance','cash'),
  ('create_po','hr','purchases'),('decide_po','finance','purchases'),('receive_po','hr','purchases'),('cancel_po','hr','purchases'),
  ('add_letter','hr','letters'),('set_letter_state','hr','letters'),
  ('add_contract','hr','lifecycle'),('add_candidate','hr','lifecycle'),('move_candidate','hr','lifecycle'),('hire_candidate','hr','lifecycle'),
  ('request_separation','hr','lifecycle'),('decide_separation','finance','lifecycle'),('cancel_separation','hr','lifecycle'),('complete_separation','hr','lifecycle'),
  ('add_review','hr','lifecycle');
create table permission_denials (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  role text not null, action text not null references permission_catalog (action),
  created_by int, created_at timestamptz not null default now(),
  unique (company_id, role, action)
);
alter table permission_denials enable row level security;     -- no policy and no grant: only the functions below can touch it
create trigger audit_permission_denials after insert or delete on permission_denials for each row execute function audit();

-- the one gate every action passes: the role must match, and the action must not be switched off for that role
create function guard(variadic roles text[]) returns void language plpgsql stable security definer set search_path = public as $$
declare ctx text; fname text; r text := app_role();
begin
  if app_uid() is null or r is null or r <> all (roles) then raise exception 'NOT_ALLOWED'; end if;
  get diagnostics ctx = pg_context;
  select (array_agg(m[1]))[2] into fname from regexp_matches(ctx, 'PL/pgSQL function (\w+)\(', 'g') as m;      -- the function that called guard
  if fname is not null and exists (select 1 from permission_denials d where d.company_id = app_cid() and d.role = r and d.action = fname) then
    raise exception 'ACTION_OFF';
  end if;
end $$;
create function my_denials() returns setof text language sql stable security definer set search_path = public as
  $$ select d.action from permission_denials d where d.company_id = app_cid() and d.role = app_role() and app_uid() is not null $$;
create function permission_list() returns table (action text, role text, area text, allowed boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if app_uid() is null or app_role() is distinct from 'hr' then raise exception 'NOT_ALLOWED'; end if;
  return query select c.action, c.role, c.area, not exists (select 1 from permission_denials d where d.company_id = app_cid() and d.role = c.role and d.action = c.action)
    from permission_catalog c order by c.area, c.action;
end $$;
create function set_permission(p_action text, p_allowed boolean) returns void
language plpgsql security definer set search_path = public as $$
declare c permission_catalog%rowtype;
begin
  if app_uid() is null or app_role() is distinct from 'hr' then raise exception 'NOT_ALLOWED'; end if;
  select * into c from permission_catalog where action = p_action;
  if not found then raise exception 'NOT_FOUND'; end if;
  if p_allowed then delete from permission_denials where company_id = app_cid() and role = c.role and action = p_action;
  else insert into permission_denials (tenant_id, company_id, role, action, created_by) values (my_tenant(), app_cid(), c.role, p_action, app_uid()) on conflict do nothing; end if;
end $$;

-- ============ backup (company data export, HR only) ============
insert into permission_catalog (action, role, area) values ('backup_export','hr','backup');
create function backup_export() returns jsonb language plpgsql security definer set search_path = public as $$
declare t text; part jsonb; tables jsonb := '{}'; comp jsonb;
begin
  perform guard('hr');
  for t in select c.table_name from information_schema.columns c join information_schema.tables x on x.table_schema = c.table_schema and x.table_name = c.table_name and x.table_type = 'BASE TABLE'
           where c.table_schema = 'public' and c.column_name = 'company_id' order by c.table_name loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x) - ''rows''), ''[]'') from %I x where company_id = $1', t) into part using app_cid();
    tables := tables || jsonb_build_object(t, part);
  end loop;
  select jsonb_build_object('id', c.id, 'name_ar', c.name_ar, 'name_en', c.name_en) into comp from companies c where c.id = app_cid();
  tables := tables || jsonb_build_object('users', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'email', u.email, 'name_ar', u.name_ar, 'name_en', u.name_en, 'active', u.active)), '[]')
                                                    from users u join memberships m on m.user_id = u.id where m.company_id = app_cid()));
  insert into audit_log (tenant_id, company_id, user_id, table_name, row_id, action) values (my_tenant(), app_cid(), app_uid(), 'backup', 0, 'export');
  return jsonb_build_object('company', comp, 'tables', tables);
end $$;


-- ============ pay rules, allowances and penalties (HR) ============
insert into permission_catalog (action, role, area) values ('add_adjustment','hr','payroll'),('remove_adjustment','hr','payroll'),('set_pay_rules','hr','payroll');

create function add_adjustment(p_employee int, p_month date, p_kind text, p_amount numeric, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare e employees%rowtype; m date := date_trunc('month', p_month)::date;
begin
  perform guard('hr');
  if m > date_trunc('month', current_date)::date or m < date_trunc('month', current_date - interval '12 months')::date then raise exception 'BAD_MONTH'; end if;
  select * into e from employees where id = p_employee and company_id = app_cid();
  if not found then raise exception 'NOT_FOUND'; end if;
  if payroll_locked(app_cid(), m, m) then raise exception 'MONTH_LOCKED'; end if;
  insert into payroll_adjustments (tenant_id, company_id, employee_id, month, kind, amount, note, created_by)
    values (e.tenant_id, e.company_id, e.id, m, p_kind, p_amount, btrim(p_note), app_uid());
end $$;

create function remove_adjustment(p_id int) returns void
language plpgsql security definer set search_path = public as $$
declare x payroll_adjustments%rowtype;
begin
  perform guard('hr');
  select * into x from payroll_adjustments where id = p_id and company_id = app_cid();
  if not found then raise exception 'NOT_FOUND'; end if;
  if payroll_locked(app_cid(), x.month, x.month) then raise exception 'MONTH_LOCKED'; end if;
  delete from payroll_adjustments where id = x.id;
end $$;

-- the overtime factor, and the point where a longer or larger request also needs finance (the second step of each chain)
create function pay_rules() returns table (overtime_multiplier numeric, advance_from numeric, leave_from numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform guard('hr','finance');
  return query select pay_overtime_mult(),
    (select f.min_value from approval_flows f where f.company_id = app_cid() and f.kind = 'advance' and f.step_no = 2),
    (select f.min_value from approval_flows f where f.company_id = app_cid() and f.kind = 'leave' and f.step_no = 2);
end $$;

create function set_pay_rules(p_overtime numeric, p_advance_from numeric, p_leave_from numeric) returns void
language plpgsql security definer set search_path = public as $$
declare t int;
begin
  perform guard('hr');
  if p_overtime is null or p_overtime < 1 or p_overtime > 3 then raise exception 'BAD_RATE'; end if;
  if p_advance_from is null or p_advance_from < 100 or p_advance_from > 5000 then raise exception 'BAD_LIMIT'; end if;
  if p_leave_from is null or p_leave_from < 1 or p_leave_from > 60 or p_leave_from <> trunc(p_leave_from) then raise exception 'BAD_LIMIT'; end if;
  select tenant_id into t from companies where id = app_cid();
  insert into pay_settings (tenant_id, company_id, overtime_multiplier) values (t, app_cid(), round(p_overtime, 2))
    on conflict (company_id) do update set overtime_multiplier = excluded.overtime_multiplier;
  update approval_flows set min_value = p_advance_from where company_id = app_cid() and kind = 'advance' and step_no = 2;
  update approval_flows set min_value = p_leave_from where company_id = app_cid() and kind = 'leave' and step_no = 2;
end $$;

-- ============ departments (organisation chart) ============
create table departments (
  id serial primary key,
  tenant_id int not null, company_id int not null,
  code text not null, name_ar text not null, name_en text not null,
  parent_id int, head_id int,
  created_by int, created_at timestamptz not null default now(),
  constraint departments_code_check check (code ~ '^[A-Z0-9-]{2,12}$'),
  constraint departments_name_check check (length(btrim(name_ar)) between 2 and 80 and length(btrim(name_en)) between 2 and 80),
  constraint departments_code_unique unique (company_id, code),
  constraint departments_not_own_parent check (parent_id is distinct from id),
  unique (id, company_id, tenant_id),
  foreign key (company_id, tenant_id) references companies (id, tenant_id),
  foreign key (parent_id, company_id, tenant_id) references departments (id, company_id, tenant_id),
  foreign key (head_id, company_id, tenant_id) references employees (id, company_id, tenant_id)
);
alter table employees add column department_id int;
alter table employees add foreign key (department_id, company_id, tenant_id) references departments (id, company_id, tenant_id);
create trigger audit_departments after insert or update or delete on departments for each row execute function audit();
alter table departments enable row level security;
create policy p_departments on departments for select using (company_id = app_cid() and app_role() in ('hr','finance'));
grant select on departments to app_user;
grant usage on sequence departments_id_seq to app_user;

-- a department can never sit under itself, however far down
create function dept_would_loop(p_id int, p_parent int) returns boolean
language sql stable security definer set search_path = public as $$
  with recursive up as (
    select id, parent_id from departments where id = p_parent and company_id = app_cid()
    union all
    select d.id, d.parent_id from departments d join up on d.id = up.parent_id where d.company_id = app_cid()
  ) select exists (select 1 from up where id = p_id) $$;

create function add_department(p_code text, p_name_ar text, p_name_en text, p_parent int, p_head int) returns int
language plpgsql security definer set search_path = public as $$
declare id int;
begin
  perform guard('hr');
  if p_head is not null and not exists (select 1 from employees where employees.id = p_head and company_id = app_cid() and status <> 'ended') then
    raise exception 'BAD_HEAD'; end if;
  insert into departments (tenant_id, company_id, code, name_ar, name_en, parent_id, head_id, created_by)
    values (my_tenant(), app_cid(), upper(btrim(p_code)), btrim(p_name_ar), btrim(p_name_en), p_parent, p_head, app_uid())
    returning departments.id into id;
  return id;
end $$;

create function set_department(p_id int, p_name_ar text, p_name_en text, p_parent int, p_head int) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform guard('hr');
  if p_parent is not null and (p_parent = p_id or dept_would_loop(p_id, p_parent)) then raise exception 'DEPT_CYCLE'; end if;
  if p_head is not null and not exists (select 1 from employees where employees.id = p_head and company_id = app_cid() and status <> 'ended') then
    raise exception 'BAD_HEAD'; end if;
  update departments set name_ar = btrim(p_name_ar), name_en = btrim(p_name_en), parent_id = p_parent, head_id = p_head
    where departments.id = p_id and company_id = app_cid();
  get diagnostics n = row_count;
  if n = 0 then raise exception 'NOT_FOUND'; end if;
  return n;
end $$;

create function remove_department(p_id int) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform guard('hr');
  if not exists (select 1 from departments where id = p_id and company_id = app_cid()) then raise exception 'NOT_FOUND'; end if;
  if exists (select 1 from departments where parent_id = p_id) or exists (select 1 from employees where department_id = p_id) then
    raise exception 'DEPT_NOT_EMPTY'; end if;
  delete from departments where id = p_id and company_id = app_cid();
  get diagnostics n = row_count;
  return n;
end $$;

-- put workers in a department (or take them out with null); returns how many were changed
create function set_employee_department(p_employees int[], p_dept int) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform guard('hr');
  if p_dept is not null and not exists (select 1 from departments where id = p_dept and company_id = app_cid()) then raise exception 'NOT_FOUND'; end if;
  update employees set department_id = p_dept where employees.id = any(p_employees) and company_id = app_cid() and department_id is distinct from p_dept;
  get diagnostics n = row_count;
  return n;
end $$;

grant execute on function add_department(text,text,text,int,int), set_department(int,text,text,int,int), remove_department(int), set_employee_department(int[],int), dept_would_loop(int,int) to app_user;
insert into permission_catalog (action, role, area) values
  ('add_department','hr','departments'),('set_department','hr','departments'),('remove_department','hr','departments'),('set_employee_department','hr','departments');

-- ============ simulated bank transfer file ============
-- Lists what a bank file would hold for a run that is already approved or paid. There are no bank accounts anywhere in the system:
-- the "account" column is a made-up reference, and the file is labelled as a simulation.
create function payroll_bank_file(p_run int) returns table (seq int, code text, name_ar text, name_en text, net numeric, state text)
language plpgsql stable security definer set search_path = public as $$
declare s text;
begin
  perform guard('finance');
  select r.state into s from payroll_runs r where r.id = p_run and r.company_id = app_cid();
  if not found then raise exception 'NOT_FOUND'; end if;
  if s = 'draft' then raise exception 'RUN_NOT_FINAL'; end if;
  return query select (row_number() over (order by e.code))::int, e.code, e.name_ar, e.name_en, l.net, s
    from payroll_lines l join employees e on e.id = l.employee_id
    where l.run_id = p_run and l.net > 0 order by e.code;
end $$;
grant execute on function payroll_bank_file(int) to app_user;
insert into permission_catalog (action, role, area) values ('payroll_bank_file','finance','payroll');
