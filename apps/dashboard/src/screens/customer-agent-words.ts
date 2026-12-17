// Our agents under the names a customer would give a team member, and what each one does for them. An agent
// that is only a test or a helper is left out (null), and the three website-check agents are one "Website checker".

export interface CustomerAgent {
  name: string
  does: string
}

const MAP: Record<string, CustomerAgent | null> = {
  research: { name: 'Market researcher', does: 'Reads your website and the web to learn your business.' },
  research_merge: {
    name: 'Market researcher',
    does: 'Reads your website and the web to learn your business.',
  },
  questionnaire: { name: 'Onboarding assistant', does: 'Asks you only what it could not find out.' },
  facts_rules: { name: 'Facts and rules checker', does: 'Keeps what we say about you true and safe.' },
  brief_choices: { name: 'Strategist', does: 'Plans your marketing from what you approved.' },
  strategist: { name: 'Strategist', does: 'Plans your marketing from what you approved.' },
  copywriter: { name: 'Copywriter', does: 'Writes your posts and captions.' },
  creative_director: { name: 'Creative director', does: 'Picks the best version of each post.' },
  report_questions: { name: 'Website checker', does: 'Checks your website and how AI answers name you.' },
  report_probe: { name: 'Website checker', does: 'Checks your website and how AI answers name you.' },
  report_explain: { name: 'Website checker', does: 'Checks your website and how AI answers name you.' },
  summary: null,
}

// Null for an agent that is not shown to customers; an unknown agent gets a plain fallback so it is never hidden by mistake.
export function customerAgent(agent: string): CustomerAgent | null {
  if (agent in MAP) return MAP[agent] ?? null
  const spaced = agent.replace(/_/g, ' ')
  return { name: spaced.charAt(0).toUpperCase() + spaced.slice(1), does: '' }
}
