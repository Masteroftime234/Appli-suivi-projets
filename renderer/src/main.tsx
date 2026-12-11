import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { loadPrefs } from './lib/prefs'
import './index.css'

// Les préférences (thème, accent…) sont appliquées AVANT le premier affichage : pas de flash de couleurs.
void loadPrefs().then((prefs) => {
  ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
    <React.StrictMode>
      <App startPage={prefs.startPage} />
    </React.StrictMode>
  )
})
