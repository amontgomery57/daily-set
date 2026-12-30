import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { TestBar } from './testsite.jsx'  // must load before App: it answers the app's writes
import App from './App.jsx'
import LiveTable from './table.jsx'
import RacePage from './race.jsx'
import TimedPage from './timed.jsx'
import Home from './home.jsx'

// Test site: / lists every prototype. /table starts a live table and /t/CODE
// joins one. /race plays a deck alone and /race#GAME races a saved game.
// Anything else (/daily, group invites) is the normal site.
const path = window.location.pathname.replace(/\/$/, '')
const invited = new URLSearchParams(window.location.search).has('join')
const table = path.match(/^\/(?:table|t\/([A-Za-z0-9]{4}))$/)
const page = path === '' && !invited ? 'home' : table ? 'table' : path === '/race' ? 'race' : path === '/timed' ? 'timed' : 'daily'
const view = { '#sets': 'sets', '#archive': 'archives', '#account': 'account' }[window.location.hash]

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <TestBar page={page} />
    {page === 'home' ? <Home /> : page === 'race' ? <RacePage /> : page === 'timed' ? <TimedPage />
      : table ? <LiveTable initialCode={table[1]?.toUpperCase() || null} /> : <App initialView={view} />}
  </StrictMode>,
)
