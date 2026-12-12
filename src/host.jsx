import React, { useEffect, useState } from 'react'
import { ArrowRight, BarChart3, BookOpen, CalendarDays, Check, ChevronRight, Clock3, Download, FlaskConical, House, LockKeyhole, LogOut, Play, Plus, Puzzle, QrCode, Sparkles, Trophy, Users, Zap } from 'lucide-react'
import QRCode from 'qrcode'
import { Brand } from './brand.jsx'
import { formatTime, rpc, supabase } from './api.js'
import sample from './practice.json'

const tabs = [
  ['Dashboard', House], ['Competition', CalendarDays], ['Participants', Users],
  ['Leaderboard', Trophy], ['Content & Clues', BookOpen], ['Invitations & QR', QrCode],
  ['Results & Export', Download],
]
const statuses = {
  setup: ['Configure', 'Registration not open'], open: ['Open', 'Registration open'],
  locked: ['Locked', 'Registration locked'], running: ['In progress', 'Registration open'], closed: ['Closed', 'Round closed'],
}
const transitions = {
  setup: [['Open registration', 'open']],
  open: [['Lock registration', 'locked']],
  locked: [['Reopen registration', 'open']],
  running: [['Lock registration', 'locked'], ['Close round', 'closed']],
  closed: [],
}
const defaults = () => sample.words.map(({ answer, clue, reference }) => ({ answer, clue, reference }))
const emptyDashboard = { round: null, rounds: [], players: [] }

function csvValue(value) {
  const content = String(value ?? '')
  const safe = /^[\s\u0000-\u001f]*[=+@-]|^[\t\r\n]/.test(content) ? "'" + content : content
  return '"' + safe.replaceAll('"', '""') + '"'
}

function exportResults(players) {
  const rows = [['Rank', 'Name', 'Score', 'Words found', 'Hints', 'Time to score (ms)', 'Status'],
    ...players.map((player, index) => [player.found ? index + 1 : '', player.name, player.score, player.found, player.hints, player.timeMs, player.status])]
  const url = URL.createObjectURL(new Blob(['\uFEFF' + rows.map(row => row.map(csvValue).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'christmas-unwrapped-results.csv'
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Invite({ round }) {
  const [qr, setQr] = useState('')
  const [notice, setNotice] = useState('')
  const link = round ? `${location.origin}/play?invite=${round.invite}` : ''
  useEffect(() => {
    let live = true
    if (link) QRCode.toDataURL(link, { width: 640, margin: 4, color: { dark: '#103b2e', light: '#ffffff' } })
      .then(image => { if (live) setQr(image) })
      .catch(() => { if (live) setNotice('The QR code could not be generated. Share the link below.') })
    return () => { live = false }
  }, [link])
  return <section className="panel section"><h2>Invitations & QR</h2>
    {round ? <><p>Share this invitation with the players in {round.title}. They can register while registration is open.</p>
      {qr && <img width="240" height="240" src={qr} alt="QR code for the round invitation"/>}
      <label htmlFor="invite-url">Player invitation</label><input id="invite-url" readOnly value={link} onFocus={event => event.target.select()}/>
      <div className="actions"><button className="button primary" onClick={async () => {
        try { await navigator.clipboard.writeText(link); setNotice('Invitation copied.') }
        catch { setNotice('Select and copy the invitation link above.') }
      }}>Copy link</button><a href={link} className="button subtle" target="_blank" rel="noreferrer">Open invitation <ArrowRight size={16}/></a>{qr && <a href={qr} download="christmas-invitation.png" className="button subtle"><Download size={16}/> Download QR</a>}</div>
      <p role="status">{notice}</p>
    </> : <p>Create a round to generate its invitation.</p>}
  </section>
}

function Results({ wordCount, players, ranked, participants, allResults, search }) {
  const list = participants || allResults ? players : ranked
  const query = search.trim().toLowerCase()
  const matched = list.map((player, index) => ({ ...player, rank: index + 1 }))
    .filter(player => player.name.toLowerCase().includes(query) || player.status.toLowerCase().includes(query))
  return <section className="panel section">
    <div className="section-heading"><div><h2>{participants ? 'Participants' : allResults ? 'Round results' : 'Leaderboard'}</h2>
      <p>{participants ? 'Registration and play status for this round.' : allResults ? 'Export every registration, including unfinished attempts and players without a score.' : 'Higher score, faster time to score, then fewer hints. Registration order breaks exact ties.'}</p></div>
      {!participants && <button className="button primary" disabled={!list.length} onClick={() => exportResults(list)}><Download size={16}/> Export CSV</button>}
    </div>
    {matched.length ? <div className="table-wrap"><table><thead><tr>
      {!participants && <th scope="col">Rank</th>}<th scope="col">Player</th><th scope="col">Status</th><th scope="col">Words</th><th scope="col">Hints</th><th scope="col">Time</th><th scope="col">Score</th>
    </tr></thead><tbody>{matched.map(p => <tr key={p.id}>
      {!participants && <td>{p.found ? p.rank : '—'}</td>}<th scope="row">{p.name}</th><td>{p.status}</td><td>{p.found} / {wordCount}</td><td>{p.hints}</td><td>{p.found ? formatTime(p.timeMs) : '—'}</td><td>{p.score}</td>
    </tr>)}</tbody></table></div> : <p className="empty">{query ? 'No matching players.' : participants || allResults ? 'No players have registered yet.' : 'Results appear when players find a word.'}</p>}
  </section>
}

function RoundControls({ round, busy, act, go }) {
  const status = round?.status
  const steps = ['Configure', 'Open', 'In progress', 'Closed']
  const step = ['setup', 'open', 'running', 'closed'].indexOf(status === 'locked' ? 'open' : status)
  return <section className="panel event-panel">
    <div className="section-heading"><h2><CalendarDays/> Event status</h2><span className="status">{status ? statuses[status][1] : 'No round'}</span></div>
    <p className="event-title">{round?.title || 'Official competition'}</p>
    <ol className="steps">{steps.map((label, index) => <li key={label} className={index <= step ? 'reached' : ''} aria-current={index === step ? 'step' : undefined}><i>{index < step ? <Check size={12}/> : null}</i>{label}</li>)}</ol>
    <div className="event-actions">
      {round ? <>
        {transitions[status].map(([label, target], index) => <button key={target} className={`button ${index === 0 ? 'danger' : 'subtle'}`} disabled={busy} onClick={() => act(target)}>{target === 'running' ? <Play size={16}/> : <LockKeyhole size={16}/>} {label}</button>)}
        <button className="button subtle" onClick={() => go('Invitations & QR')}><QrCode size={16}/> View invitation & QR</button>
      </> : <button className="button primary" onClick={() => go('Competition')}><Plus size={17}/> Configure a round</button>}
    </div>
  </section>
}

export function Host() {
  const [session, setSession] = useState(undefined)
  const [dashboard, setDashboard] = useState(emptyDashboard)
  const [roundId, setRoundId] = useState('')
  const [tab, setTab] = useState('Dashboard')
  const [search, setSearch] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [title, setTitle] = useState('Christmas Unwrapped — Official Round')
  const [minutes, setMinutes] = useState(10)
  const [draft, setDraft] = useState(defaults)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [refreshError, setRefreshError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [updated, setUpdated] = useState(null)
  const [pendingStatus, setPendingStatus] = useState(null)
  const userId = session?.user?.id
  const { round, rounds, players } = dashboard
  const wordCount = round?.wordCount ?? sample.words.length
  const ranked = players.filter(player => player.found > 0)
  const canCreate = !rounds.some(item => item.status !== 'closed')

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next))
    return () => data.subscription.unsubscribe()
  }, [])
  useEffect(() => {
    if (!userId) return
    let live = true
    let fetching = false
    async function refresh() {
      if (fetching) return
      fetching = true
      try {
        const value = await rpc('cu_host_dashboard', { p_round: roundId || null })
        if (live) { setRefreshError(''); setDashboard(value); setLoaded(true); setUpdated(new Date()); }
      } catch (problem) {
        if (live) setRefreshError(problem.message)
      } finally { fetching = false }
    }
    refresh()
    const timer = setInterval(refresh, 5000)
    return () => { live = false; clearInterval(timer) }
  }, [userId, roundId])

  async function run(action) {
    setBusy(true)
    setError('')
    try { await action() }
    catch (problem) { setError(problem.message) }
    finally { setBusy(false) }
  }
  function go(next) { setTab(next); setSearch('') }

  function changeStatus(target) {
    if (target === 'running' || target === 'closed') {
      setPendingStatus({ target, round: round.id })
      return
    }
    updateStatus(round.id, target)
  }
  function updateStatus(id, status) {
    run(async () => {
      await rpc('cu_host_status', { p_round: id, p_status: status })
      setDashboard(await rpc('cu_host_dashboard', { p_round: id }))
      setUpdated(new Date())
    })
  }

  if (!session) return <main className="page-wrap auth-page">
    <header className="player-header"><Brand/><a href="/" className="button subtle">Player home</a></header>
    <div className="auth-layout">
      <section className="hero auth-hero"><div className="hero-copy"><p className="eyebrow"><Sparkles size={15}/> CHRISTMAS UNWRAPPED</p><h1>Gather for the<br/>Christmas story.</h1><p className="hero-description">Manage your event and see who finds the most words.</p></div></section>
      <form className="panel section auth-form" onSubmit={event => {
        event.preventDefault()
        run(async () => {
          const { error: problem } = await supabase.auth.signInWithPassword({ email, password })
          if (problem) throw problem
          setPassword('')
        })
      }}>
        <LockKeyhole className="icon-gold" size={23}/><h2>Host sign-in</h2>
        {error && <p className="notice error" role="alert">{error}</p>}
        <label htmlFor="email">Email</label><input id="email" type="email" required autoComplete="username" value={email} onChange={event => setEmail(event.target.value)}/>
        <label htmlFor="password">Password</label><input id="password" type="password" required autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)}/>
        <button className="button primary" disabled={busy || session === undefined}>Sign in <ArrowRight size={16}/></button>
      </form>
    </div>
  </main>

  const signOut = () => run(async () => {
    const { error: problem } = await supabase.auth.signOut()
    if (problem) throw problem
    setDashboard(emptyDashboard)
    setRoundId('')
    setLoaded(false)
  })
  const controls = <RoundControls round={round} busy={busy} act={changeStatus} go={go}/>
  return <div className="host-layout">
    <aside className="sidebar"><Brand/><nav aria-label="Host navigation">{tabs.map(([label, Icon]) => <button key={label} className={tab === label ? 'active' : ''} aria-current={tab === label ? 'page' : undefined} onClick={() => go(label)}><Icon size={19}/><span>{label}</span></button>)}</nav><button className="signout" onClick={signOut}><LogOut size={18}/> Sign out</button></aside>
    <main className="host-main">
      <header className="host-header"><input type="search" aria-label="Search participants" placeholder="Search participants…" value={search} onChange={event => { setSearch(event.target.value); setTab('Participants') }}/><div className="host-avatar"><span>{(session.user.email || 'H').charAt(0).toUpperCase()}</span><div><strong>Event host</strong><small>{session.user.email}</small></div></div></header>
      <div className="host-title"><p className="eyebrow"><Sparkles size={15}/> CHRISTMAS UNWRAPPED</p><h1>{tab === 'Dashboard' ? 'Competition dashboard' : tab}</h1>{tab === 'Dashboard' && <p>Manage your Christmas Unwrapped competition.</p>}</div>
      {error && <p className="notice error" role="alert">{error}</p>}
      {refreshError && <p className="notice error" role="alert">{refreshError}</p>}
      {!loaded && !refreshError && !error && <p role="status">Loading dashboard…</p>}
      {loaded && <>
        {rounds.length > 1 && <div className="round-picker"><label htmlFor="round-picker">Viewing round</label><select id="round-picker" value={round?.id || ''} onChange={event => setRoundId(event.target.value)}>{rounds.map(item => <option key={item.id} value={item.id}>{item.title} · {statuses[item.status][0]}</option>)}</select></div>}
        {tab === 'Dashboard' && <div className="dashboard-grid">
          <section className="hero host-hero"><div className="hero-copy">
            <p className="eyebrow">CHRISTMAS UNWRAPPED</p><h2>An interactive<br/>Christmas competition</h2><p className="hero-script">Discover the words. Uncover the story.</p>
            <div className="hero-stats"><span><Puzzle/><b>{wordCount}<small>Hidden words</small></b></span><span><Clock3/><b>{round ? round.duration / 60 : 10}<small>Minutes</small></b></span><span><Trophy/><b>3<small>Winners</small></b></span></div>
            <div className="actions"><button className="button gold" onClick={() => go('Competition')}><Play size={16}/> {canCreate ? 'Start a new round' : 'Manage round'}</button><a className="button glass" href="/practice" target="_blank" rel="noreferrer"><FlaskConical size={16}/> Practice mode</a></div>
          </div></section>
          {controls}
          <div className="overview-stack"><section className="panel section overview"><div className="section-heading"><h2><BarChart3/> Live overview</h2>{updated && <small className="updated">Updated {updated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</small>}</div>
            <div className="metrics">{[['Registered', Users, players.length], ['Playing now', Play, players.filter(p => p.status === 'Playing').length], ['Completed', Check, players.filter(p => p.status === 'Completed').length], ['Expired', Clock3, players.filter(p => p.status === 'Expired').length]].map(([label, Icon, value]) => <div key={label}><Icon size={20}/><b>{value}<small>{label}</small></b></div>)}</div></section>
          <section className="panel section"><h2><Zap/> Quick actions</h2><div className="quick-actions">{[['Competition', Play, 'Run competition'], ['Content & Clues', BookOpen, 'Edit game content'], ['Invitations & QR', QrCode, 'Share invitation'], ['Results & Export', Download, 'Export results']].map(([target, Icon, label]) => <button key={target} onClick={() => go(target)}><Icon size={20}/>{label}</button>)}</div></section></div>
          <section className="panel section podium"><h2><Trophy/> Top three {round?.status !== 'closed' && <small>· Provisional</small>}</h2><p>Ranked by score, time and hints.</p>
            {ranked.length ? <ol>{ranked.slice(0, 3).map((player, i) => <li key={player.id}><span className={`medal medal-${i + 1}`}>{i + 1}</span><div><strong>{player.name}</strong><small>{player.found} / {wordCount} words · {player.hints} {player.hints === 1 ? 'hint' : 'hints'} · {formatTime(player.timeMs)}</small></div><b>{player.score} pts</b></li>)}</ol> : <p className="empty">The top three will appear as players solve clues.</p>}
            <button className="button subtle" onClick={() => go('Leaderboard')}>View full leaderboard <ArrowRight size={17}/></button>
          </section>
          <blockquote className="footer-quote"><span>“</span> Beyond the gifts and celebrations lies a promise fulfilled, a Saviour born, and a love that came near.</blockquote>
        </div>}
        {tab === 'Competition' && <div className="competition-grid">
          {canCreate && <form className="panel section" onSubmit={event => {
            event.preventDefault()
            run(async () => {
              const id = await rpc('cu_host_create', { p_title: title, p_duration: Number(minutes) * 60, p_entries: draft })
              setRoundId(id)
              setDashboard(await rpc('cu_host_dashboard', { p_round: id }))
            })
          }}><h2>Configure a new round</h2><label htmlFor="round-name">Round title</label><input id="round-name" value={title} required maxLength={80} onChange={event => setTitle(event.target.value)}/>
            <label htmlFor="minutes">Minutes per player</label><input id="minutes" type="number" min="1" max="30" required value={minutes} onChange={event => setMinutes(event.target.value)}/>
            <div className="actions"><button className="button primary" disabled={busy}><Plus size={17}/> Create round</button><button type="button" className="button subtle" onClick={() => go('Content & Clues')}>Review clues <ChevronRight size={16}/></button></div>
          </form>}{controls}
          {round && !['running', 'closed'].includes(round.status) && <button className="button subtle" onClick={() => changeStatus('closed')}>Close this round</button>}
        </div>}
        {tab === 'Content & Clues' && <section className="panel section"><div className="section-heading"><div><h2>Next round’s words & clues</h2><p>Answers must be 3–15 letters. Changes apply when you create a round.</p></div><button className="button subtle" onClick={() => setDraft(defaults())}>Reset defaults</button></div>
          <div className="editor">{draft.map(({ answer, clue, reference }, i) => <fieldset key={i}><legend>Clue {i + 1}</legend><input aria-label={`Answer ${i + 1}`} maxLength={15} value={answer} onChange={event => setDraft(draft.map((entry, index) => i === index ? { ...entry, answer: event.target.value.toUpperCase().replace(/[^A-Z]/g, '') } : entry))}/><input aria-label={`Clue ${i + 1}`} maxLength={160} value={clue} onChange={event => setDraft(draft.map((entry, index) => i === index ? { ...entry, clue: event.target.value } : entry))}/><input className="reference-input" aria-label={`Reference ${i + 1}`} placeholder="Reference (optional)" maxLength={120} value={reference} onChange={event => setDraft(draft.map((entry, index) => i === index ? { ...entry, reference: event.target.value } : entry))}/></fieldset>)}</div>
          <button className="button primary" onClick={() => go('Competition')}>Go to competition <ArrowRight size={17}/></button>
        </section>}
        {tab === 'Invitations & QR' && <Invite key={round?.id} round={round}/>}
        {['Participants', 'Leaderboard', 'Results & Export'].includes(tab) && <Results wordCount={wordCount} players={players} ranked={ranked} allResults={tab === 'Results & Export'} participants={tab === 'Participants'} search={search}/>}
      </>}
      {pendingStatus && <section className="confirm-bar" role="alert"><strong>{pendingStatus.target === 'running' ? 'Start the round and close registration?' : 'Close this round and end all active attempts?'}</strong><button className="button danger" disabled={busy} onClick={() => { updateStatus(pendingStatus.round, pendingStatus.target); setPendingStatus(null) }}>Confirm</button><button className="button subtle" onClick={() => setPendingStatus(null)}>Cancel</button></section>}
    </main>
  </div>
}
