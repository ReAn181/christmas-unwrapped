import React, { lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowRight, FlaskConical, LockKeyhole, Sparkles, Star } from 'lucide-react'
import { Brand } from './brand.jsx'
import './style.css'

const Host = lazy(() => import('./host.jsx').then(module => ({ default: module.Host })))
const Player = lazy(() => import('./player.jsx').then(module => ({ default: module.Player })))

function Landing() {
  return <main className="landing page-wrap">
    <header className="player-header"><Brand /><a className="button subtle" href="/host"><LockKeyhole size={16}/> Host sign-in</a></header>
    <section className="hero landing-hero">
      <div className="hero-copy">
        <p className="eyebrow"><Sparkles size={15}/> CHRISTMAS UNWRAPPED</p>
        <h1>Discover the words.<br/>Uncover the story.</h1>
        <p className="hero-description">A Christmas word search inspired by the Nativity. Follow 18 clues and see how many words you can find in 10 minutes.</p>
        <a className="button gold" href="/practice"><FlaskConical size={18}/> Play a practice round <ArrowRight size={17}/></a>
      </div>
    </section>
    <div className="landing-note"><Star size={21}/><p>Playing in the competition? Open the invitation link or scan the QR code shared by your host.</p></div>
  </main>
}

const path = window.location.pathname.replace(/\/$/, '')
const invite = path === '/play' ? new URLSearchParams(window.location.search).get('invite') : null
const app = path === '/host' ? <Host/> : path === '/practice' ? <Player practice/> : path === '/play' ? <Player invite={invite}/> : <Landing/>
createRoot(document.querySelector('#root')).render(<Suspense fallback={<p className="loading" role="status">Opening Christmas Unwrapped…</p>}>{app}</Suspense>)
