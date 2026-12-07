import { createRoot } from 'react-dom/client'
import './styles/global.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(<App />)

// PWA sin conexion (sw/hub-sw.template.js, generado en el build). Solo en produccion: en desarrollo
// y en las pruebas E2E (servidor de Vite) no hay sw.js y un service worker viejo estorbaria.
if (import.meta.env.PROD && 'serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(new URL('sw.js', document.baseURI), { scope: './' }).catch(() => {
      // Sin service worker el Hub funciona igual, solo que no abre sin red.
    })
  })
}
