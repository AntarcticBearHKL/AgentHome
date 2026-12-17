import React from 'react'
import { createRoot } from 'react-dom/client'
import PersonApp from './PersonApp'
import ResearchApp from './research/ResearchApp'
import ResearchPersonApp from './research/ResearchPersonApp'
import './styles.css'
import './research/research.css'

function route() {
  const hash = window.location.hash
  const researchPerson = /^#\/research-person\/(.+)$/.exec(hash)
  if (researchPerson?.[1]) return <ResearchPersonApp personId={decodeURIComponent(researchPerson[1])} />
  if (hash === '#/research') return <ResearchApp />
  const match = /^#\/person\/(.+)$/.exec(hash)
  if (match?.[1]) return <PersonApp personId={decodeURIComponent(match[1])} />
  return <ResearchApp />
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>{route()}</React.StrictMode>,
)
