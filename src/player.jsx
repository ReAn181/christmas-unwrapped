import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, Check, Clock3, Flag, Lightbulb, Play, Puzzle, Trophy } from 'lucide-react'
import { pathBetween, score } from '../lib/game.mjs'
import { formatTime, rpc } from './api.js'
import { Brand } from './brand.jsx'
import sample from './practice.json'

const empty = { phase: 'ready', score: 0, found: 0, hints: 0, highlights: [] }
const clues = sample.words.map(({ id, answer, clue }) => ({ id, clue, length: answer.length }))
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const coordinate = index => [Math.floor(index / 15), index % 15]

function practiceMove(current, action, extra) {
  const now = Date.now()
  if (action === 'start') {
    return { ...empty, phase: 'playing', title: 'Practice round', grid: sample.grid.join(''), clues, deadline: now + 600000, now }
  }
  if (current.phase !== 'playing') return current
  if (now >= current.deadline || action === 'finish') return { ...current, phase: now >= current.deadline ? 'expired' : 'completed', now }
  const word = sample.words.find(({ id, start, end }) => action === 'hint'
    ? id === extra.p_word
    : (start === extra.p_first && end === extra.p_last) || (end === extra.p_first && start === extra.p_last))
  if (!word) return { ...current, message: 'Keep looking!' }
  const old = current.highlights.find(item => item.id === word.id)
  if (old?.answer || (old && action === 'hint')) return { ...current, message: old?.answer ? 'Already found.' : null }
  const reveal = action === 'hint' ? { id: word.id, start: word.start } : { ...word }
  const highlights = [...current.highlights.filter(item => item.id !== word.id), reveal]
  const solved = highlights.filter(item => item.answer).map(item => item.id)
  const hintIds = action === 'hint' ? [...(current.hintIds || []), word.id] : (current.hintIds || [])
  return { ...current, now, highlights, hintIds, found: solved.length, hints: hintIds.length, score: score(solved, hintIds),
    phase: solved.length === clues.length ? 'completed' : 'playing', message: action === 'select' ? 'Word found!' : null }
}

function Board({ grid, highlights, enabled, onSelect }) {
  const [first, setFirst] = useState(null)
  const [hover, setHover] = useState(null)
  const [focused, setFocused] = useState(0)
  const pointer = useRef(null)
  const board = useRef(null)
  const completed = new Set()
  const hinted = new Set()
  for (const hit of highlights) {
    if (hit.end == null) hinted.add(hit.start)
    else for (const [row, col] of pathBetween(coordinate(hit.start), coordinate(hit.end))) completed.add(row * 15 + col)
  }
  const preview = first !== null && hover !== null ? pathBetween(coordinate(first), coordinate(hover)) : null
  const selection = new Set((preview || []).map(([row, col]) => row * 15 + col))

  function activate(index) {
    if (!enabled) return
    if (first === null) {
      setFirst(index)
      setHover(index)
    } else {
      if (index !== first) onSelect(first, index)
      setFirst(null)
      setHover(null)
    }
  }

  function hit(event) {
    const cell = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-cell]')
    return cell && board.current.contains(cell) ? Number(cell.dataset.cell) : null
  }

  return <div className="board" ref={board} aria-label="15 by 15 word search"
    onKeyDown={event => {
      if (event.key === 'Escape') { setFirst(null); setHover(null); return }
      const index = Number(event.target.dataset.cell)
      const [row, col] = coordinate(index)
      const vectors = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }
      const move = vectors[event.key]
      if (!move || !Number.isInteger(index)) return
      event.preventDefault()
      const nextRow = row + move[0], nextCol = col + move[1]
      if (nextRow < 0 || nextRow >= 15 || nextCol < 0 || nextCol >= 15) return
      const next = nextRow * 15 + nextCol
      board.current.querySelector(`[data-cell="${next}"]`).focus()
      if (first !== null) setHover(next)
    }}
    onPointerDown={event => {
      const index = hit(event)
      if (!enabled || index === null || event.button !== 0) return
      pointer.current = { id: event.pointerId, index }
      event.currentTarget.setPointerCapture(event.pointerId)
      setHover(index)
    }}
    onPointerMove={event => {
      if (!enabled) return
      const index = hit(event)
      setHover(index)
      if (pointer.current && index !== null && index !== pointer.current.index) setFirst(pointer.current.index)
    }}
    onPointerUp={event => {
      if (pointer.current?.id !== event.pointerId) return
      const { index } = pointer.current
      const end = hit(event)
      pointer.current = null
      if (end !== null && end !== index) {
        if (enabled) onSelect(index, end)
        setFirst(null)
        setHover(null)
      } else if (end === index) activate(end)
      else { setFirst(null); setHover(null) }
    }}
    onPointerCancel={() => { pointer.current = null; setFirst(null); setHover(null) }}
  >
    {[...grid].map((letter, index) => <button type="button" key={index} data-cell={index}
      disabled={!enabled} tabIndex={focused === index ? 0 : -1} onFocus={() => setFocused(index)} aria-label={`${letter}, row ${Math.floor(index / 15) + 1}, column ${index % 15 + 1}`}
      aria-pressed={first === index || completed.has(index)}
      className={[completed.has(index) && 'found', hinted.has(index) && 'hinted', (first === index || selection.has(index)) && 'selected'].filter(Boolean).join(' ')}
      onClick={event => { if (event.detail === 0) activate(index) }}
    >{letter}</button>)}
  </div>
}

export function Player({ practice = false, invite }) {
  const [state, setState] = useState(practice ? empty : null)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [clock, setClock] = useState(Date.now())
  const [offset, setOffset] = useState(0)
  const [confirmFinish, setConfirmFinish] = useState(false)
  const inFlight = useRef(null)
  const latest = useRef(state)
  const key = `cu-attempt:${invite}`
  const validInvite = uuid.test(invite || '')

  const move = useCallback(async (action = 'state', extra = {}) => {
    if (inFlight.current && action === 'state') return
    while (inFlight.current) await inFlight.current
    if (!practice && !validInvite) {
      setError('This invitation link is incomplete. Ask the host for a fresh link.')
      return
    }
    let unlock
    inFlight.current = new Promise(resolve => { unlock = resolve })
    if (action !== 'state') setBusy(true)
    try {
      let result
      if (practice) result = practiceMove(latest.current, action, extra)
      else {
        let ticket = localStorage.getItem(key)
        if (action === 'join' && !ticket) {
          ticket = crypto.randomUUID()
          localStorage.setItem(key, ticket)
        }
        result = await rpc('cu_player', { p_invite: invite, p_ticket: ticket, p_action: action, ...extra })
      }
      if (result.now) setOffset(new Date(result.now).getTime() - Date.now())
      latest.current = result
      setState(result)
      setError('')
    } catch (problem) {
      setError(problem.message)
    } finally {
      inFlight.current = null
      unlock()
      setBusy(false)
    }
  }, [practice, validInvite, invite, key])

  useEffect(() => {
    if (practice) return
    move()
    const timer = setInterval(() => {
      if (!latest.current || ['open', 'waiting', 'setup', 'locked', 'playing', 'running'].includes(latest.current.phase)) move()
    }, 5000)
    return () => clearInterval(timer)
  }, [move, practice])

  const deadline = state?.deadline ? new Date(state.deadline).getTime() : 0
  const remaining = Math.max(0, deadline - (clock + offset))
  useEffect(() => {
    if (state?.phase !== 'playing') return
    const timer = setInterval(() => setClock(Date.now()), 200)
    return () => clearInterval(timer)
  }, [state?.phase])
  useEffect(() => {
    if (state?.phase === 'playing' && remaining === 0) move(practice ? 'finish' : 'state')
  }, [remaining, state?.phase, move, practice])

  const playing = state?.phase === 'playing'
  const done = ['completed', 'expired'].includes(state?.phase)
  const canPlay = playing && !busy && remaining > 0
  const start = () => { setClock(Date.now()); move('start') }

  return <main className="page-wrap player-page">
    <header className="player-header"><Brand/><a href="/" className="button subtle"><ArrowLeft size={16}/> Home</a></header>
    <div className="player-title"><p className="eyebrow">{practice ? 'PRACTICE MODE' : 'OFFICIAL COMPETITION'}</p><h1>{state?.title || 'Christmas word search'}</h1></div>
    {error && <div className="notice error" role="alert">{error}</div>}
    {!state && !error && <p role="status">Opening your invitation…</p>}
    {!state && error && <a className="button primary" href="/practice">Open practice mode</a>}

    {state && !state.grid && <section className="panel entry">
      {practice && <><Puzzle className="icon-gold" size={30}/><h2>Ready to unwrap Christmas?</h2><p>Find the words hidden across, down, and diagonally in either direction. Select the first and last letters or drag across the word.</p><p>Practice runs for 10 minutes and keeps its scores on this page.</p><button className="button primary" onClick={start}><Play size={17}/> Start practice</button></>}
      {state.phase === 'open' && <form onSubmit={event => { event.preventDefault(); move('join', { p_name: name }) }}>
        <h2>Register to play</h2><label htmlFor="player-name">Display name</label><input id="player-name" required minLength={2} maxLength={48} value={name} onChange={event => setName(event.target.value)}/>
        <button className="button primary" disabled={busy}>Join round</button>
      </form>}
      {state.phase === 'waiting' && <><h2>You’re registered, {state.name}</h2><p>{state.roundStatus === 'running' ? 'Your timer begins when you start.' : 'This page updates when your host starts the round.'}</p>{state.roundStatus === 'running' && <button className="button primary" disabled={busy} onClick={start}><Play size={17}/> Start word search</button>}</>}
      {(state.phase === 'setup' || state.phase === 'locked' || state.phase === 'running') && <><h2>Registration is closed</h2><p>Registration is currently unavailable. You can play a practice round while you wait.</p><a className="button primary" href="/practice">Try practice</a></>}
      {done && !practice && <><h2>This round has ended</h2><a className="button primary" href="/practice">Try practice</a></>}
    </section>}

    {state?.grid && <>
      <div className="game-stats">
        <span><Clock3 size={19}/> {playing ? formatTime(Math.ceil(remaining / 1000) * 1000) : 'Round ended'}</span>
        <span><Puzzle size={19}/> {state.found} / {state.clues.length} found</span>
        <span><Trophy size={19}/> {state.score} pts</span>
      </div>
      {done && <div className="notice success" role="status"><strong>{state.phase === 'completed' ? 'Round complete.' : 'Time is up.'}</strong> You scored {state.score} points and used {state.hints} {state.hints === 1 ? 'hint' : 'hints'}. {practice && <button className="button subtle" onClick={start}>Play again</button>}</div>}
      <div className="game-layout">
        <section className="panel play-panel">
          <div className="board-info"><p>Drag across a word, or select its first and last letters.</p><p aria-live="polite">{state.message || ''}</p></div>
          <Board key={state.deadline} grid={state.grid} highlights={state.highlights} enabled={canPlay} onSelect={(p_first, p_last) => move('select', { p_first, p_last })}/>
          {playing && (confirmFinish ? <div className="finish-row"><span>Finish and keep this score?</span><button className="button danger" disabled={busy} onClick={() => { setConfirmFinish(false); move('finish') }}>Finish</button><button className="button subtle" onClick={() => setConfirmFinish(false)}>Keep playing</button></div> : <button className="button subtle" disabled={!canPlay} onClick={() => setConfirmFinish(true)}><Flag size={15}/> Finish round</button>)}
        </section>
        <section className="panel clue-panel"><h2>Christmas clues</h2><p>A hint reveals the starting tile. Solving a hinted word earns 7 points.</p>
          <ol>{state.clues.map(({ id, clue, length }) => {
            const highlight = state.highlights.find(item => item.id === id)
            return <li key={id} className={highlight?.answer ? 'solved' : ''}>
              <div><strong>{highlight?.answer || clue}</strong><small>{highlight?.answer ? (highlight.reference || 'Found') : `${length} letters${highlight ? ' · Hint used' : ''}`}</small></div>
              {highlight?.answer ? <Check size={19}/> : <button className="icon-button" aria-label={`Hint for ${clue}`} title="Reveal first tile" disabled={!canPlay || !!highlight} onClick={() => move('hint', { p_word: id })}><Lightbulb size={18}/></button>}
            </li>
          })}</ol>
        </section>
      </div>
    </>}
  </main>
}
