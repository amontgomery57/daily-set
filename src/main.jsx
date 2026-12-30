import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './testsite.jsx'  // must load before App: it answers the app's writes
import Shell from './shell.jsx'

// Test site: shell.jsx has one tab for each thing being tested. The full site
// with these features in place is still in App.jsx.
createRoot(document.getElementById('root')).render(<StrictMode><Shell /></StrictMode>)
