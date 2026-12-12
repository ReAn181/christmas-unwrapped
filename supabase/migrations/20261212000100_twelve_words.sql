create or replace function public.cu_host_create(p_title text, p_duration integer, p_entries jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  puzzle jsonb;
  new_id uuid;
begin
  perform cu_private.require_host();
  if p_entries is null or jsonb_typeof(p_entries) <> 'array' or jsonb_array_length(p_entries) not in (12,18) then
    raise exception 'Enter 12 or 18 words and clues.';
  end if;
  if (select count(distinct value->>'answer') from jsonb_array_elements(p_entries)) <> jsonb_array_length(p_entries)
    or exists (select 1 from jsonb_array_elements(p_entries)
      where coalesce(value->>'answer','') !~ '^[A-Z]{3,15}$'
        or reverse(value->>'answer') = value->>'answer'
        or char_length(trim(coalesce(value->>'clue',''))) not between 1 and 160
        or char_length(coalesce(value->>'reference','')) > 120)
    or exists (select 1 from jsonb_array_elements(p_entries) a, jsonb_array_elements(p_entries) b
      where a.value->>'answer' <> b.value->>'answer'
        and (strpos(a.value->>'answer', b.value->>'answer') > 0
          or strpos(a.value->>'answer', reverse(b.value->>'answer')) > 0)) then
    raise exception 'Use distinct, non-palindromic answers of 3–15 letters. No answer can contain another answer forwards or backwards.';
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

create or replace function public.cu_host_dashboard(p_round uuid default null) returns jsonb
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
  return jsonb_build_object('rounds',round_list,'round',(to_jsonb(selected)-'grid'-'words') || jsonb_build_object('wordCount',jsonb_array_length(selected.words)),'players',rows);
end;
$$;

create or replace function public.cu_player(p_invite uuid, p_ticket uuid default null, p_action text default 'state',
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
    if round.status not in ('open','running') then raise exception 'Registration is currently closed.'; end if;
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
    if attempt.id is null or round.status not in ('open','running','locked') then raise exception 'The host has not started this round.'; end if;
    if attempt.started_at is null then
      update cu_private.attempts set started_at = now_at where id = attempt.id returning * into attempt;
    end if;
  end if;
  if attempt.started_at is not null then
    deadline := attempt.started_at + make_interval(secs => round.duration);
  end if;
  if p_action in ('select','hint','finish') and deadline > now_at
    and attempt.finished_at is null and round.status in ('open','running','locked') then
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
          finished_at = case when cardinality(a.found) + 1 = jsonb_array_length(round.words) then now_at end
        where id = attempt.id returning * into attempt;
        message := 'Word found!';
      end if;
    elsif p_action = 'hint' then
      if p_word is null or p_word not between 1 and jsonb_array_length(round.words) then raise exception 'Choose a clue.'; end if;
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
    when round.status = 'running' then 'open'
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
  return jsonb_build_object('title',round.title,'duration',round.duration,'roundStatus',case when phase = 'waiting' then 'running' else round.status end,
    'phase',phase,'name',attempt.name,'deadline',deadline,'now',now_at,'message',message,
    'grid',case when attempt.started_at is not null then round.grid end,
    'clues',clues,'highlights',highlights,'score',coalesce(attempt.score,0),
    'hints',coalesce(cardinality(attempt.hints),0),'found',coalesce(cardinality(attempt.found),0));
exception when unique_violation then
  raise exception 'That display name is already registered for this round.';
end;
$$;

notify pgrst, 'reload schema';
