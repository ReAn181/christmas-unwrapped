import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { validatePuzzle } from '../lib/game.mjs'

const payload = JSON.parse(await readFile(new URL('../src/practice.json', import.meta.url)))
const migration = await readFile(new URL('../supabase/migrations/20261210000100_christmas_unwrapped.sql', import.meta.url), 'utf8')

test('migration enforces the official competition lifecycle and ranking', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  const hostId = randomUUID()
  const player1 = randomUUID()
  const player2 = randomUUID()
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql as
      'select nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid';
  `)
  await db.exec(migration)
  await db.exec(await readFile(new URL('../supabase/migrations/20261210000200_rolling_entry.sql', import.meta.url), 'utf8'))
  await db.exec(await readFile(new URL('../supabase/migrations/20261212000100_twelve_words.sql', import.meta.url), 'utf8'))
  assert.equal(payload.words.length, 12)
  assert.ok(validatePuzzle(payload.grid, payload.words))
  const one = async (sql, parameters = []) => (await db.query(sql, parameters)).rows[0]?.result
  const dashboard = () => one('select cu_host_dashboard() as result')
  const status = (id, phase) => one('select cu_host_status($1,$2) as result', [id, phase])
  const create = () => one('select cu_host_create($1,$2,$3) as result', ['Christmas Test', 60, JSON.stringify(payload.words)])

  await db.exec('set role anon')
  await assert.rejects(dashboard, /permission denied/)
  await assert.rejects(db.query('select * from cu_private.attempts'), /permission denied/)
  await db.exec('set role authenticated')
  await assert.rejects(dashboard, /host access/)
  await db.exec('reset role')
  await db.query('insert into auth.users values ($1)', [hostId])
  await db.query('insert into cu_private.hosts values ($1)', [hostId])
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [hostId])
  await db.exec('set role authenticated')

  assert.equal((await dashboard()).round, null)
  const id = await create()
  await assert.rejects(create, /Close the active round/)
  const { round } = await dashboard()
  assert.equal(round.id, id)
  assert.equal(round.wordCount, 12)
  assert.equal(round.grid, undefined)
  assert.equal(round.words, undefined)
  assert.equal(round.status, 'setup')
  const play = (ticket, action = 'state', name = null, a = null, b = null, clue = null) =>
    one('select cu_player($1,$2,$3,$4,$5,$6,$7) as result', [round.invite, ticket, action, name, a, b, clue])

  await assert.rejects(play(player1, 'join', 'Rebekah'), /currently closed/)
  await assert.rejects(status(id, 'running'), /already changed/)
  await status(id, 'open')
  await db.exec('set role anon')
  assert.equal((await play(player1)).grid, null)
  assert.equal((await play(player1, 'join', '  Rebekah  ')).name, 'Rebekah')
  assert.equal((await play(player1, 'join', 'Ignored retry')).name, 'Rebekah')
  await assert.rejects(play(player2, 'join', 'REBEKAH'), /already registered/)
  assert.equal((await play(player2, 'join', 'Joy')).phase, 'waiting')
  const early = await play(player1, 'start')
  assert.equal(early.phase, 'playing')

  await db.exec('set role authenticated')
  await status(id, 'locked')
  assert.equal((await play(player1, 'start')).deadline, early.deadline)
  await assert.rejects(play(randomUUID(), 'join', 'Late'), /currently closed/)
  await status(id, 'running')
  assert.equal((await play(null)).phase, 'open')
  await db.exec('begin')
  const late = randomUUID()
  await play(late, 'join', 'Late')
  assert.ok(Date.parse((await play(late, 'start')).deadline) > Date.parse(early.deadline))
  await db.exec('rollback')
  await db.exec('reset role')
  const puzzle = (await db.query('select grid,words from cu_private.rounds')).rows[0]
  assert.equal(validatePuzzle(puzzle.grid.match(/.{15}/g), puzzle.words), true)
  await db.exec('begin')
  for (const entry of puzzle.words) {
    const result = await play(player1, 'select', null, entry.start, entry.end)
    assert.equal(result.phase, result.found === 12 ? 'completed' : 'playing')
  }
  assert.equal((await play(player1)).score, 120)
  await db.exec('rollback')
  const word = puzzle.words[0]
  const another = puzzle.words[1]

  await db.exec('set role anon')
  assert.equal((await play(null)).grid, null)
  const playing = await play(player1, 'start')
  assert.equal(playing.phase, 'playing')
  assert.equal(playing.grid.length, 225)
  assert.equal(playing.clues[0].answer, undefined)
  assert.equal((await play(player1, 'start')).deadline, playing.deadline)
  assert.equal((await play(player1, 'select', null, -1, 225)).score, 0)
  const hinted = await play(player1, 'hint', null, null, null, word.id)
  assert.equal(hinted.highlights[0].start, word.start)
  assert.equal(hinted.highlights[0].end, undefined)
  assert.equal((await play(player1, 'hint', null, null, null, word.id)).hints, 1)
  const solved = await play(player1, 'select', null, word.end, word.start)
  assert.equal(solved.highlights[0].answer, word.answer)
  assert.equal(solved.score, 7)
  assert.equal((await play(player1, 'select', null, word.start, word.end)).score, 7)
  assert.equal((await play(player1, 'finish')).phase, 'completed')
  assert.equal((await play(player1, 'select', null, another.start, another.end)).score, 7)

  await play(player2, 'start')
  assert.equal((await play(player2, 'select', null, word.start, word.end)).score, 10)
  await db.exec('reset role')
  await db.query("update cu_private.attempts set started_at=clock_timestamp()-interval '61 seconds' where id=$1", [player2])
  await db.exec('set role anon')
  const expired = await play(player2, 'select', null, another.start, another.end)
  assert.equal(expired.phase, 'expired')
  assert.equal(expired.score, 10)

  await db.exec('set role authenticated')
  const live = await dashboard()
  assert.deepEqual(live.players.map(p => [p.name, p.status, p.score]), [['Joy','Expired',10],['Rebekah','Completed',7]])
  assert.ok(live.players.every(player => player.timeMs >= 0))
  await status(id, 'closed')
  assert.equal((await dashboard()).round.status, 'closed')
  assert.notEqual(await create(), id)
})
