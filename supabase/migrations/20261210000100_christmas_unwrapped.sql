begin;

create schema cu_private;
revoke all on schema cu_private from public, anon, authenticated;

create table cu_private.hosts (user_id uuid primary key references auth.users(id) on delete cascade);

create table cu_private.rounds (
  id uuid primary key default gen_random_uuid(),
  invite uuid unique not null default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 80),
  duration integer not null check (duration between 60 and 1800),
  status text not null default 'setup' check (status in ('setup','open','locked','running','closed')),
  created_at timestamptz not null default clock_timestamp(),
  closed_at timestamptz,
  grid text not null check (length(grid) = 225),
  words jsonb not null
);

create unique index cu_one_active_round on cu_private.rounds ((true)) where status <> 'closed';

create table cu_private.attempts (
  id uuid primary key,
  round_id uuid not null references cu_private.rounds(id),
  name text not null,
  normalized_name text not null,
  registered_at timestamptz not null default clock_timestamp(),
  started_at timestamptz,
  finished_at timestamptz,
  found integer[] not null default '{}',
  hints integer[] not null default '{}',
  score integer not null default 0,
  time_ms integer not null default 0,
  unique (round_id, normalized_name)
);

alter table cu_private.hosts enable row level security;
alter table cu_private.rounds enable row level security;
alter table cu_private.attempts enable row level security;
revoke all on all tables in schema cu_private from public, anon, authenticated;

create function cu_private.require_host() returns void
language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from cu_private.hosts where user_id = auth.uid()) then
    raise exception 'This account does not have host access.';
  end if;
end;
$$;

create function cu_private.puzzle(entries jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  board text[];
  placed jsonb;
  word jsonb;
  answer text;
  row_no integer;
  col_no integer;
  dr integer;
  dc integer;
  last_row integer;
  last_col integer;
  pos integer;
  fits boolean;
  completed boolean;
  matches integer;
  letters text;
  distance integer;
begin
  for attempt in 1..60 loop
    board := array_fill(''::text, array[225]);
    placed := '[]'::jsonb;
    completed := true;
    for word in select value from jsonb_array_elements(entries) order by length(value->>'answer') desc, value->>'id' loop
      answer := word->>'answer';
      distance := length(answer) - 1;
      fits := false;
      for trial in 1..280 loop
        row_no := floor(random()*15)::integer;
        col_no := floor(random()*15)::integer;
        dr := floor(random()*3)::integer - 1;
        dc := floor(random()*3)::integer - 1;
        last_row := row_no + distance*dr;
        last_col := col_no + distance*dc;
        if (dr = 0 and dc = 0) or last_row not between 0 and 14 or last_col not between 0 and 14 then
          continue;
        end if;
        fits := true;
        for k in 0..distance loop
          pos := 1 + (row_no + k*dr)*15 + col_no + k*dc;
          if board[pos] not in ('', substr(answer,k+1,1)) then
            fits := false;
            exit;
          end if;
        end loop;
        if fits then
          for k in 0..distance loop
            board[1 + (row_no + k*dr)*15 + col_no + k*dc] := substr(answer,k+1,1);
          end loop;
          placed := placed || jsonb_build_array(word || jsonb_build_object(
            'start', row_no*15+col_no, 'end', last_row*15+last_col
          ));
          exit;
        end if;
      end loop;
      if not fits then
        completed := false;
        exit;
      end if;
    end loop;
    if not completed then continue; end if;
    for k in 1..225 loop
      if board[k] = '' then board[k] := chr(65+floor(random()*26)::integer); end if;
    end loop;
    for word in select value from jsonb_array_elements(placed) loop
      answer := word->>'answer';
      distance := length(answer)-1;
      matches := 0;
      for origin in 0..224 loop
        if board[origin+1] <> left(answer,1) then continue; end if;
        for row_step in -1..1 loop
          for col_step in -1..1 loop
            last_row := origin/15 + distance*row_step;
            last_col := origin%15 + distance*col_step;
            if (row_step = 0 and col_step = 0) or last_row not between 0 and 14 or last_col not between 0 and 14 then
              continue;
            end if;
            letters := '';
            for k in 0..distance loop
              letters := letters || board[1 + origin + k*(15*row_step+col_step)];
            end loop;
            if letters = answer then matches := matches+1; end if;
          end loop;
        end loop;
      end loop;
      if matches <> 1 then
        completed := false;
        exit;
      end if;
    end loop;
    if completed then
      return jsonb_build_object('grid',array_to_string(board,''),'words',placed);
    end if;
  end loop;
  raise exception 'These words could not fit in one grid. Try shortening some answers.';
end;
$$;

create function public.cu_host_create(p_title text, p_duration integer, p_entries jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  puzzle jsonb;
  new_id uuid;
begin
  perform cu_private.require_host();
  if p_entries is null or jsonb_typeof(p_entries) <> 'array' or jsonb_array_length(p_entries) <> 18 then
    raise exception 'Enter exactly 18 words and clues.';
  end if;
  if (select count(distinct value->>'answer') from jsonb_array_elements(p_entries)) <> 18
    or exists (select 1 from jsonb_array_elements(p_entries)
      where coalesce(value->>'answer','') !~ '^[A-Z]{3,15}$'
        or reverse(value->>'answer') = value->>'answer'
        or char_length(trim(coalesce(value->>'clue',''))) not between 1 and 160
        or char_length(coalesce(value->>'reference','')) > 120)
    or exists (select 1 from jsonb_array_elements(p_entries) a, jsonb_array_elements(p_entries) b
      where a.value->>'answer' <> b.value->>'answer'
        and (strpos(a.value->>'answer', b.value->>'answer') > 0
          or strpos(a.value->>'answer', reverse(b.value->>'answer')) > 0)) then
    raise exception 'Use 18 distinct, non-palindromic answers of 3–15 letters. No answer can contain another answer forwards or backwards.';
  end if;
  if p_title is null or length(trim(p_title)) not between 1 and 80 or p_duration is null or p_duration not between 60 and 1800 then
    raise exception 'Enter a round title and a duration between 1 and 30 minutes.';
  end if;
  if exists (select 1 from cu_private.rounds where status <> 'closed') then
    raise exception 'Close the active round before creating another.';
  end if;
  select cu_private.puzzle(jsonb_agg(jsonb_build_object(
    'id', ordinality, 'answer', value->>'answer', 'clue', trim(value->>'clue'),
    'reference', trim(coalesce(value->>'reference',''))
  ))) into puzzle from jsonb_array_elements(p_entries) with ordinality;
  insert into cu_private.rounds (title,duration,grid,words)
  values (trim(p_title),p_duration,puzzle->>'grid',puzzle->'words') returning id into new_id;
  return new_id;
exception when unique_violation then
  raise exception 'Close the active round before creating another.';
end;
$$;

create function public.cu_host_status(p_round uuid, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform cu_private.require_host();
  update cu_private.rounds
  set status = p_status, closed_at = case when p_status = 'closed' then clock_timestamp() end
  where id = p_round and (
    (status = 'setup' and p_status in ('open','closed'))
    or (status = 'open' and p_status in ('locked','running','closed'))
    or (status = 'locked' and p_status in ('open','running','closed'))
    or (status = 'running' and p_status = 'closed')
  );
  if not found then raise exception 'This round has already changed. Refresh and try again.'; end if;
end;
$$;

create function public.cu_host_dashboard(p_round uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  selected cu_private.rounds%rowtype;
  round_list jsonb;
  rows jsonb;
  checked_at timestamptz := clock_timestamp();
begin
  perform cu_private.require_host();
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,'status',status)
    order by created_at desc), '[]'::jsonb) into round_list from cu_private.rounds;
  select * into selected from cu_private.rounds
  where p_round is null or id = p_round order by created_at desc limit 1;
  if selected.id is null then return jsonb_build_object('rounds',round_list,'round',null,'players','[]'::jsonb); end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',id,'name',name,'score',score,'timeMs',time_ms,'hints',cardinality(hints),'found',cardinality(a.found),
    'status',case
      when finished_at is not null then 'Completed'
      when selected.status = 'closed' or checked_at >= started_at + make_interval(secs => selected.duration) then 'Expired'
      when started_at is not null then 'Playing'
      else 'Registered'
    end,'started',started_at is not null
  ) order by score desc,time_ms,cardinality(hints),registered_at,id),'[]'::jsonb)
  into rows from cu_private.attempts a where round_id = selected.id;
  return jsonb_build_object('rounds',round_list,'round',to_jsonb(selected)-'grid'-'words','players',rows);
end;
$$;

create function public.cu_player(p_invite uuid, p_ticket uuid default null, p_action text default 'state',
  p_name text default null, p_first integer default null, p_last integer default null, p_word integer default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  round cu_private.rounds%rowtype;
  attempt cu_private.attempts%rowtype;
  now_at timestamptz;
  deadline timestamptz;
  word jsonb;
  name_clean text;
  message text;
  clues jsonb;
  highlights jsonb;
  phase text;
begin
  select * into round from cu_private.rounds where invite = p_invite for share;
  if round.id is null then raise exception 'This invitation could not be found.'; end if;
  if p_action is null or p_action not in ('state','join','start','select','hint','finish') then
    raise exception 'Invalid game action.';
  end if;
  if p_ticket is not null then
    select * into attempt from cu_private.attempts where id = p_ticket and round_id = round.id for update;
  end if;
  if p_action = 'join' and attempt.id is null then
    if round.status <> 'open' then raise exception 'Registration is currently closed.'; end if;
    name_clean := trim(regexp_replace(normalize(coalesce(p_name,''), NFKC),'[[:space:]]+',' ','g'));
    if p_ticket is null or char_length(name_clean) not between 2 and 48 or name_clean ~ '[[:cntrl:]]' then
      raise exception 'Enter a display name between 2 and 48 characters.';
    end if;
    insert into cu_private.attempts (id,round_id,name,normalized_name)
    values (p_ticket,round.id,name_clean,lower(name_clean)) on conflict (id) do nothing;
    select * into attempt from cu_private.attempts where id = p_ticket and round_id = round.id for update;
    if attempt.id is null then raise exception 'Use a different invitation session.'; end if;
  end if;
  now_at := clock_timestamp();
  if p_action = 'start' then
    if attempt.id is null or round.status <> 'running' then raise exception 'The host has not started this round.'; end if;
    if attempt.started_at is null then
      update cu_private.attempts set started_at = now_at where id = attempt.id returning * into attempt;
    end if;
  end if;
  if attempt.started_at is not null then
    deadline := attempt.started_at + make_interval(secs => round.duration);
  end if;
  if p_action in ('select','hint','finish') and deadline > now_at
    and attempt.finished_at is null and round.status = 'running' then
    if p_action = 'select' then
      select value into word from jsonb_array_elements(round.words)
      where ((value->>'start')::int = p_first and (value->>'end')::int = p_last)
        or ((value->>'start')::int = p_last and (value->>'end')::int = p_first);
      if word is null then
        message := 'Keep looking!';
      elsif (word->>'id')::int = any(attempt.found) then
        message := 'Already found.';
      else
        update cu_private.attempts a
        set found = array_append(a.found,(word->>'id')::int),
          score = score + case when (word->>'id')::int = any(hints) then 7 else 10 end,
          time_ms = floor(extract(epoch from now_at-started_at)*1000)::int,
          finished_at = case when cardinality(a.found) = 17 then now_at end
        where id = attempt.id returning * into attempt;
        message := 'Word found!';
      end if;
    elsif p_action = 'hint' then
      if p_word is null or p_word not between 1 and 18 then raise exception 'Choose a clue.'; end if;
      if not (p_word = any(attempt.found) or p_word = any(attempt.hints)) then
        update cu_private.attempts set hints = array_append(hints,p_word)
        where id = attempt.id returning * into attempt;
      end if;
    else
      update cu_private.attempts set finished_at = now_at where id = attempt.id returning * into attempt;
    end if;
  end if;
  phase := case
    when attempt.finished_at is not null then 'completed'
    when round.status = 'closed' or deadline <= now_at then 'expired'
    when deadline is not null then 'playing'
    when attempt.id is not null then 'waiting'
    else round.status
  end;
  if attempt.started_at is not null then
    select jsonb_agg(jsonb_build_object('id',value->'id','clue',value->'clue',
      'length',length(value->>'answer')) order by (value->>'id')::int)
      into clues from jsonb_array_elements(round.words);
    select coalesce(jsonb_agg(jsonb_build_object('id',value->'id','start',value->'start')
      || case when (value->>'id')::int = any(attempt.found)
        then jsonb_build_object('end',value->'end','answer',value->'answer','reference',value->'reference') else '{}'::jsonb end),'[]'::jsonb)
      into highlights from jsonb_array_elements(round.words)
      where (value->>'id')::int = any(attempt.found || attempt.hints);
  end if;
  return jsonb_build_object('title',round.title,'duration',round.duration,'roundStatus',round.status,
    'phase',phase,'name',attempt.name,'deadline',deadline,'now',now_at,'message',message,
    'grid',case when attempt.started_at is not null then round.grid end,
    'clues',clues,'highlights',highlights,'score',coalesce(attempt.score,0),
    'hints',coalesce(cardinality(attempt.hints),0),'found',coalesce(cardinality(attempt.found),0));
exception when unique_violation then
  raise exception 'That display name is already registered for this round.';
end;
$$;

revoke execute on function public.cu_host_create(text,integer,jsonb),
  public.cu_host_status(uuid,text), public.cu_host_dashboard(uuid),
  public.cu_player(uuid,uuid,text,text,integer,integer,integer) from public, anon, authenticated;
grant execute on function public.cu_host_create(text,integer,jsonb),
  public.cu_host_status(uuid,text), public.cu_host_dashboard(uuid) to authenticated;
grant execute on function public.cu_player(uuid,uuid,text,text,integer,integer,integer) to anon, authenticated;

notify pgrst, 'reload schema';
commit;
