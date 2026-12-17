import React, { useEffect, useMemo, useState } from 'react'
import type { ExperimentResults, ExperimentStatus } from '../../../shared/research'

/** View 3 and view 4 (03 §4, §5) on the output in the results folder. */

const EXP_NAMES: Record<string, string> = {
  E1: 'Path A main', E2: 'Path B appliances', E3: 'Path B whole house', E4: 'Price response',
  E5: 'Ablations', E6: 'Hawthorne', E9: 'Action sequences',
}
const EXP_SOURCES: Record<string, string> = {
  E1: 'ATUS test respondents · diary day', E2: 'REFIT test houses · one day per season',
  E3: 'London (ONS mix) · winter and summer', E4: 'London · event days and matched days',
  E5: 'E1 and E2 subset · 8 ablations', E6: 'E1 and E2 subset · A6', E9: 'CASAS test homes',
}

function fmt(x: unknown, nd = 2): string {
  if (typeof x !== 'number' || !Number.isFinite(x)) return '–'
  return x.toFixed(nd)
}

function shortTokens(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`
  return String(n)
}

export function RunsView({ onOpenRun }: { onOpenRun: (dir: string) => void }) {
  const [list, setList] = useState<ExperimentStatus[]>([])
  const [pick, setPick] = useState<string>('')
  const [cond, setCond] = useState<string>('')
  useEffect(() => {
    const load = () => void window.grid.researchExperiments().then((l) => {
      setList(l)
      setPick((p) => p || l[0]?.id || '')
    })
    load()
    const t = window.setInterval(load, 15_000)
    return () => window.clearInterval(t)
  }, [])
  const exp = list.find((e) => e.id === pick)
  const cells = exp ? exp.cells.filter((c) => !cond || c.condition === cond) : []
  return (
    <div className="rh-runs">
      <aside className="rh-left">
        <div className="rh-side-title">Experiments</div>
        {list.length === 0 && <p className="rh-muted">No experiment has run yet.</p>}
        {list.map((e) => {
          const done = e.conditions.reduce((a, c) => a + c.done, 0)
          return (
            <button key={e.id} className={`rh-exp-row ${pick === e.id ? 'on' : ''}`} onClick={() => { setPick(e.id); setCond('') }}>
              <span><b>{e.id}</b> {EXP_NAMES[e.id] ?? ''}</span>
              <span className="rh-exp-frac">{done}/{e.total} <i title="Frozen">❄</i></span>
            </button>
          )
        })}
      </aside>
      <section className="rh-runs-main">
        {exp && (
          <>
            <header className="rh-runs-head">
              <div>
                <div className="rh-runs-title">{exp.id} {EXP_NAMES[exp.id]}</div>
                <div className="rh-muted">{EXP_SOURCES[exp.id]} · test split · DeepSeek V4.1 Flash</div>
              </div>
              <div className="rh-runs-total">{exp.total} household-days</div>
            </header>
            <table className="rh-table rh-cond-table">
              <thead><tr><th>Condition</th><th>Household-days</th><th>Progress</th><th>Valid</th><th>Rejections</th><th>Tokens</th></tr></thead>
              <tbody>
                {exp.conditions.map((c) => (
                  <tr key={c.id} className={cond === c.id ? 'on' : ''} onClick={() => setCond(cond === c.id ? '' : c.id)}>
                    <td><b>{c.id}</b></td>
                    <td>{c.total}</td>
                    <td>
                      <div className="rh-bar"><div style={{ width: `${(100 * c.done) / Math.max(1, c.total)}%` }} /></div>
                      <span className="rh-bar-n">{Math.round((100 * c.done) / Math.max(1, c.total))}%</span>
                    </td>
                    <td>{c.done ? `${c.valid}/${c.done}` : '–'}</td>
                    <td>{c.rejectionRate === null ? '–' : `${(100 * c.rejectionRate).toFixed(1)}%`}</td>
                    <td>{c.tokens ? shortTokens(c.tokens) : '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="rh-side-title">Household-days {cond && <span>{cond}</span>}</div>
            <div className="rh-grid">
              {cells.map((c) => (
                <button key={c.id} className={`rh-cell ${c.state}`} title={`${c.condition} · ${c.houseId} · ${c.date}`}
                  disabled={c.state === 'pending' || c.state === 'failed'} onClick={() => onOpenRun(c.dir)} />
              ))}
            </div>
            <div className="rh-legend">
              <span><i className="rh-cell done" /> valid</span>
              <span><i className="rh-cell invalid" /> excluded</span>
              <span><i className="rh-cell failed" /> failed</span>
              <span><i className="rh-cell pending" /> waiting</span>
            </div>
          </>
        )}
      </section>
    </div>
  )
}

const A_ROWS: Array<[string, string]> = [
  ['participation', 'Activity participation'], ['durations', 'Activity durations'], ['wake', 'Wake time'],
  ['sleep', 'Bed time'], ['sequence', 'Activity sequence'], ['home', 'At home'], ['spouse', 'With spouse'], ['child', 'With child'],
]
const B_ROWS: Array<[string, string]> = [
  ['start_time', 'Appliance start time'], ['start_count', 'Starts per day'], ['interval', 'Start interval'],
  ['kwh', 'Daily kWh'], ['shape', 'Load shape'], ['peak', 'Peak time'], ['cv', 'Day-to-day variation'],
]

function Shape({ fr }: { fr: number | undefined }) {
  if (fr === undefined || !Number.isFinite(fr)) return <span className="rh-shape none">·</span>
  const kind = fr <= 1.2 ? 'solid' : fr <= 1.5 ? 'hatch' : 'hollow'
  return <span className={`rh-shape ${kind}`} />
}

export function ValidateView() {
  const [data, setData] = useState<ExperimentResults | null>(null)
  const [tab, setTab] = useState<'A' | 'B' | 'AB'>('A')
  const [cell, setCell] = useState<{ cond: string; metric: string } | null>(null)
  useEffect(() => { void window.grid.researchResults().then(setData) }, [])
  const block = useMemo(() => {
    if (!data) return {} as Record<string, any>
    if (tab === 'A') return { ...(data.E1 ?? {}), ...Object.fromEntries(Object.entries(data.E5E6?.A ?? {}).filter(([k]) => k !== 'Ours')) }
    return { ...(data.E2 ?? {}), ...Object.fromEntries(Object.entries(data.E5E6?.B ?? {}).filter(([k]) => k !== 'Ours')) }
  }, [data, tab])
  if (!data) {
    return <div className="rh-placeholder"><div className="rh-side-title">Validate</div><p className="rh-muted">No results yet.</p></div>
  }
  const rows = tab === 'A' ? A_ROWS : B_ROWS
  const conds = Object.keys(block).filter((k) => typeof block[k] === 'object' && block[k]?.fr)
  const detail = cell ? block[cell.cond]?.fr?.[cell.metric] : null
  const grid = data.J1 ?? {}
  return (
    <div className="rh-validate">
      <section className="rh-validate-main">
        <nav className="rh-subtabs">
          {([['A', 'A Behaviour'], ['B', 'B Electricity'], ['AB', 'A × B']] as const).map(([k, label]) => (
            <button key={k} className={tab === k ? 'on' : ''} onClick={() => { setTab(k); setCell(null) }}>{label}</button>
          ))}
        </nav>
        {tab !== 'AB' && (
          <>
            <table className="rh-map">
              <thead><tr><th />{conds.map((c) => <th key={c}>{c}</th>)}</tr></thead>
              <tbody>
                {rows.map(([key, label]) => (
                  <tr key={key}>
                    <th>{label}</th>
                    {conds.map((c) => {
                      const v = block[c]?.fr?.[key]
                      return (
                        <td key={c} className={cell?.cond === c && cell.metric === key ? 'on' : ''}
                          onClick={() => setCell({ cond: c, metric: key })} title={v ? `FR ${fmt(v.fr)}` : ''}>
                          <Shape fr={v?.fr} />
                        </td>
                      )
                    })}
                  </tr>
                ))}
                <tr className="rh-map-score">
                  <th>Score</th>
                  {conds.map((c) => <td key={c}>{fmt(block[c]?.score)}</td>)}
                </tr>
              </tbody>
            </table>
            <div className="rh-legend">
              <span><i className="rh-shape solid" /> FR ≤ 1.2</span>
              <span><i className="rh-shape hatch" /> 1.2–1.5</span>
              <span><i className="rh-shape hollow" /> &gt; 1.5</span>
            </div>
          </>
        )}
        {tab === 'AB' && (
          <svg viewBox="0 0 420 380" className="rh-scatter">
            <rect x={50} y={20} width={350} height={310} fill="none" stroke="var(--rh-line)" />
            <line x1={50 + 350 * 0.7} y1={20} x2={50 + 350 * 0.7} y2={330} stroke="var(--rh-strong)" strokeDasharray="3 3" />
            <line x1={50} y1={330 - 310 * 0.7} x2={400} y2={330 - 310 * 0.7} stroke="var(--rh-strong)" strokeDasharray="3 3" />
            <text x={56} y={34} className="rh-q">right result, wrong reasons</text>
            <text x={394} y={34} className="rh-q" textAnchor="end">sound</text>
            <text x={56} y={322} className="rh-q">not usable</text>
            <text x={394} y={322} className="rh-q" textAnchor="end">appliance bottleneck</text>
            {Object.entries(grid).filter(([, v]: [string, any]) => v.A !== null && v.B !== null && v.A !== undefined && v.B !== undefined).map(([c, v]: [string, any]) => {
              const x = 50 + 350 * v.A
              const y = 330 - 310 * v.B
              const ablation = /^A\d|^G\d/.test(c)
              return (
                <g key={c}>
                  {ablation
                    ? <rect x={x - 4} y={y - 4} width={8} height={8} transform={`rotate(45 ${x} ${y})`} fill={c === 'Ours' ? 'var(--rh-accent)' : 'var(--rh-ink)'} />
                    : <circle cx={x} cy={y} r={4.5} fill={c === 'Ours' ? 'var(--rh-accent)' : 'var(--rh-ink)'} />}
                  <text x={x + 8} y={y + 4} className="rh-pt">{c}</text>
                </g>
              )
            })}
            <text x={225} y={360} className="rh-axis" textAnchor="middle">A score · share of behaviour metrics with FR ≤ 1.2</text>
            <text x={16} y={175} className="rh-axis" textAnchor="middle" transform="rotate(-90 16 175)">B score</text>
          </svg>
        )}
      </section>
      <aside className="rh-inspector">
        {tab !== 'AB' && !detail && <p className="rh-muted">Select a cell.</p>}
        {tab !== 'AB' && detail && cell && (
          <>
            <div className="rh-inspector-title">{cell.cond} · {rows.find((r) => r[0] === cell.metric)?.[1]}</div>
            <div className="rh-kv"><span>FR</span><b>{fmt(detail.fr)}</b></div>
            <div className="rh-kv"><span>Distance sim–real</span><b>{fmt(detail.d, 3)}</b></div>
            <div className="rh-kv"><span>Real–real noise</span><b>{fmt(detail.noise, 3)}</b></div>
            <div className="rh-kv"><span>Verdict</span><b>{detail.verdict}</b></div>
            <div className="rh-kv"><span>Household-days</span><b>{block[cell.cond]?.n ?? '–'}</b></div>
            <div className="rh-kv"><span>C2ST AUC</span><b>{fmt(block[cell.cond]?.c2st)}</b></div>
          </>
        )}
        {tab === 'AB' && (
          <>
            <div className="rh-inspector-title">2 × 2 diagnosis · θ = 0.7</div>
            {Object.entries(grid).map(([c, v]: [string, any]) => (
              <div key={c} className="rh-kv"><span>{c}</span><b>A {fmt(v.A)} · B {fmt(v.B)}</b></div>
            ))}
          </>
        )}
      </aside>
    </div>
  )
}
