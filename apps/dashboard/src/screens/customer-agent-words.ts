// Our agents under the names a customer knows: the name of the role each one does (agency-roster.ts) and what it
// does for them. The summary helper is left out (null). An agent that no role claims yet gets a plain fallback
// name, so it is never hidden by mistake.
import { ROLES, type Role } from './agency-roster'

export interface CustomerAgent {
  name: string
  does: string
}

const ROLE_OF = new Map<string, Role>(
  ROLES.flatMap((role) => role.agents.map((agent) => [agent, role] as const)),
)

export function customerAgent(agent: string): CustomerAgent | null {
  if (agent === 'summary') return null
  const role = ROLE_OF.get(agent)
  if (role) return { name: role.customerName, does: role.does }
  const spaced = agent.replace(/_/g, ' ')
  return { name: spaced.charAt(0).toUpperCase() + spaced.slice(1), does: '' }
}
