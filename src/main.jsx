import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { TestBar } from './testsite.jsx'  // must load before App: it answers the app's writes
import App from './App.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <TestBar />
    <App />
  </StrictMode>,
)
