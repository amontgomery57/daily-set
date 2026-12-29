import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { TestBar } from './testsite.jsx'  // must load before App: it answers the app's writes
import App from './App.jsx'
import LiveTable from './table.jsx'

// /table starts a live table, /t/CODE joins one.
const table = window.location.pathname.match(/^\/(?:table|t\/([A-Za-z0-9]{4}))\/?$/)

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <TestBar onTable={!!table} />
    {table ? <LiveTable initialCode={table[1]?.toUpperCase() || null} /> : <App />}
  </StrictMode>,
)
