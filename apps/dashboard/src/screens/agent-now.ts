// What each agent is doing, in words, from the runs the platform already records. Nothing here is guessed: a line
// is shown only for an agent with a run.
import { formatTime } from './format'

const DOING: Record<string, string> = {
  brief_choices: 'preparing the open choices for you',
  facts_rules: 'proposing the facts and rules for you to confirm',
  strategist: 'writing your strategy brief',
  questionnaire: 'reading your website for your questionnaire',
  research: 'reading your website and the web',
  research_merge: 'putting the research together',
  trend: 'looking at what is current in your field',
  creative_director: 'picking the best version of each post',
  copywriter: 'writing your posts',
  report_questions: 'working out what buyers would ask',
  report_probe: 'asking an AI assistant about your business',
  report_explain: 'writing up your website report',
  aeo: 'writing short answers for AI search',
}

export interface Run {
  agent: string
  state: string
  startedAt: string
  finishedAt: string | null
}

// The line under one row: what its agents are doing now, or else when they last worked. `halted` (paused by the
// person, or everything stopped) never reads as working.
export function nowLine(agents: string[], runs: Run[], working: boolean, halted: boolean): string | null {
  const mine = runs.filter((r) => agents.includes(r.agent))
  if (working && !halted) {
    const current = mine.find((r) => r.state === 'running')
    if (!current) return 'Working now'
    return `Now: ${DOING[current.agent] ?? 'working'}, since ${formatTime(current.startedAt)}`
  }
  const last = mine
    .flatMap((r) => (r.finishedAt === null ? [] : [{ state: r.state, at: r.finishedAt }]))
    .sort((a, b) => b.at.localeCompare(a.at))[0]
  if (!last) return null
  if (last.state === 'succeeded') return `Last finished ${formatTime(last.at)}`
  if (last.state === 'failed') return `Last try did not finish, ${formatTime(last.at)}`
  return `Last stopped ${formatTime(last.at)}`
}
