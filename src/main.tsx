import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './ui/system/system.css'
import App from './App.tsx'
import { ErrorBoundary, RootErrorFallback } from './ui/shell/ErrorBoundary.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary fallback={(error) => <RootErrorFallback error={error} />}><App /></ErrorBoundary>
  </StrictMode>,
)
