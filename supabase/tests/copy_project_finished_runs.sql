-- A project whose finished Go run has no end time can be copied, and the run keeps its status (7 Dec, L-464).
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/copy_project_finished_runs.sql
--
-- A client's Maple Reading Room (6 Dec): "The copy could not be made." Its run was "budget_exhausted" with no
-- `ended_at`, and the copy set it to "stopped", which the run guard refuses. Self-contained; rolled back.

begin;

do $$
declare
  u        uuid := gen_random_uuid();
  proj     uuid := gen_random_uuid();
  auth_a   uuid;
  closed   uuid;
  live     uuid;
  made     jsonb;
  dst      uuid;
  r        record;
begin
  insert into auth.users (id, email) values (u, 'copy-' || u || '@promptmaster.test');
  insert into public.projects (id, user_id, title) values (proj, u, 'copy test');
  insert into public.recommendations (user_id, project_id, kind, summary, status, scope)
    values (u, proj, 'workflow', 'Run with checkpoints', 'accepted', '{"kind":"agent_authorization","policy":"checkpoint"}')
    returning id into auth_a;
  -- The window closed to update affected work, written with no end time (as the page did until 7 Dec).
  insert into public.agent_runs (user_id, project_id, policy, authorization_id, budget_steps, status)
    values (u, proj, 'checkpoint', auth_a, 5, 'running') returning id into closed;
  update public.agent_runs set status = 'budget_exhausted', stop_reason = 'Window closed to update affected work.' where id = closed;

  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  made := public.copy_project(proj);
  dst := (made ->> 'project_id')::uuid;
  if dst is null then raise exception 'the copy was not made: %', made; end if;

  select status, ended_at, stop_reason into r from public.agent_runs where project_id = dst;
  if r.status <> 'budget_exhausted' or r.ended_at is null or r.stop_reason <> 'Window closed to update affected work.' then
    raise exception 'the copied run should keep "budget_exhausted" and be ended, got % % %', r.status, r.ended_at, r.stop_reason;
  end if;
end $$;

rollback;
