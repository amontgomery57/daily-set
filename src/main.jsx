import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { TestBar } from './testsite.jsx'  // must load before App: it answers the app's writes
import App from './App.jsx'

// Test site only: open on the game being tested, not Today's Puzzle. Links to
// prototypes that have been put away land here too.
if (/^\/(|table|race|daily|t\/.*)$/.test(window.location.pathname) && !window.location.search.includes('join=')) {
  window.history.replaceState(null, '', '/timed')
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <TestBar />
    <App />
  </StrictMode>,
)
