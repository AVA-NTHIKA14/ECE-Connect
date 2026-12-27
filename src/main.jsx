import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import './index.css'
import { clearLegacyLocalData } from './services/legacyCache.js'

// Firestore is the only source of truth: remove copies left by earlier builds before any screen loads.
clearLegacyLocalData()

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
