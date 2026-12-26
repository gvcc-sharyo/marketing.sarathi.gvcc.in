import { fileURLToPath } from 'node:url'
import {
  AEO_RESULT,
  aeoAgainstInput,
  aeoJobInputSchema,
  aeoReplySchema,
  loadAgentDefinition,
  wrapData,
  type AeoInput,
  type AeoReply,
  type LoadedAgent,
} from '@mkt/shared'
import { extractJsonObject } from '../json-reply.ts'
import { ModelStopped, type ModelRequest } from '../model.ts'
import { attemptTimeoutMs } from '../model-turns.ts'
import { CostGuard } from '../report/budget.ts'
import type { JobHandler } from '../runner.ts'

export const AEO_DIR = fileURLToPath(new URL('../../../../agents/aeo/', import.meta.url))
const agent = loadAgentDefinition(AEO_DIR)

const oneLine = (text: string) => text.replace(/[\r\n]+/g, ' ')

// The one place the request is built: the job handler sends it and the evaluation sends the same one. Everything the
// business gave, its facts, the report and the names of other sites are wrapped as data; the instructions never carry them.
// No tools: the agent reads only what it is given, and the reply is JSON in the text.
export function buildAeoRequest(def: LoadedAgent, input: AeoInput, problems: string[] = []): ModelRequest {
  const business = [
    `Business: ${oneLine(input.brandName)}`,
    ...(input.place === null ? [] : [`Place: ${oneLine(input.place)}`]),
    ...input.profile.filter((p) => p.status !== 'unknown').map((p) => `${p.key}: ${oneLine(p.value)}`),
  ].join('\n')
  const facts = input.facts.map((f) => wrapData('fact', oneLine(f.statement), { id: f.id })).join('\n')
  const rules = input.rules.map((r) => `${r.kind}: ${oneLine(r.text)}`).join('\n')
  const report = [
    `Month: ${input.report.month}`,
    'AI questions and what the assistants answered:',
    ...(input.report.questions.length === 0
      ? ['None.']
      : input.report.questions.map(
          (q, i) =>
            `${i + 1}. ${oneLine(q.question)} | answers: ${q.timesAsked} | named the business: ${q.timesNamed} | named instead: ${
              q.competitorsNamed.map(oneLine).join(', ') || 'nobody'
            } | other sites cited: ${q.sitesCited.map(oneLine).join(', ') || 'none'}`,
        )),
    'What the website check found:',
    ...(input.report.findings.length === 0 ? ['None.'] : input.report.findings.map((f) => `- ${oneLine(f)}`)),
  ].join('\n')
  const again =
    problems.length === 0
      ? ''
      : `\n\nYour earlier reply was refused for these reasons. Write the whole reply again and fix them:\n${problems
          .map((p) => `- ${p}`)
          .join('\n')}`
  return {
    model: def.definition.model,
    system: def.system,
    maxTokens: def.definition.maxTokens,
    effort: def.definition.effort,
    messages: [
      {
        role: 'user',
        content: [
          `Today is ${input.today}.`,
          wrapData('business', business),
          `The confirmed facts, each with the id you cite:\n${facts}`,
          rules === '' ? '' : wrapData('rules', rules),
          wrapData('report', report),
        ]
          .filter((part) => part !== '')
          .join('\n\n')
          .concat(again),
      },
    ],
  }
}

export class AeoReplyInvalid extends Error {
  // Paths and rules only: never the model's own words (they sit over untrusted text).
  readonly problems: string[]
  constructor(problems: string[]) {
    super('The answers reply was not a valid result.')
    this.name = 'AeoReplyInvalid'
    this.problems = problems
  }
}

// The run would pass the cost ceiling the core gave it.
export class AeoOverCeiling extends Error {
  constructor() {
    super('The next model call could cost more than the ceiling for this run.')
    this.name = 'AeoOverCeiling'
  }
}

// The reply text as a checked reply: JSON found in the text, the strict schema, then the checks against the input.
export function readAeoReply(text: string, input: AeoInput): AeoReply {
  let found: Record<string, unknown>
  try {
    found = extractJsonObject(text)
  } catch {
    throw new AeoReplyInvalid(['The reply holds no JSON object.'])
  }
  const parsed = aeoReplySchema.safeParse(found)
  if (!parsed.success) {
    throw new AeoReplyInvalid(
      parsed.error.issues.slice(0, 10).map((i) => `${i.path.map(String).join('.') || 'reply'}: ${i.message}`),
    )
  }
  const issues = aeoAgainstInput(parsed.data, input)
  if (issues.length > 0) throw new AeoReplyInvalid(issues.slice(0, 10).map((i) => `${i.path}: ${i.message}`))
  return parsed.data
}

const ATTEMPTS = 2

// One job writes one month. A reply that is refused (not the shape, a fact it does not hold, a promise) is asked for
// again once, with the reasons, before the job gives up. Each request is held to the run's cost ceiling: a call whose
// worst case would pass it is not sent.
export const aeoHandler: JobHandler = async (ctx) => {
  const job = aeoJobInputSchema.parse(ctx.input)
  const guard = new CostGuard(
    BigInt(job.ceilingUsdMicros),
    Object.fromEntries(
      Object.entries(job.prices).map(([model, p]) => [
        model,
        {
          inputMicros: BigInt(p.inputMicros),
          outputMicros: BigInt(p.outputMicros),
          searchMicros: BigInt(p.searchMicros),
        },
      ]),
    ),
  )
  let problems: string[] = []
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    await ctx.checkStop()
    const request = { ...buildAeoRequest(agent, job.input, problems), timeoutMs: attemptTimeoutMs(ctx) }
    if (!guard.canAfford(request)) throw new AeoOverCeiling()
    const turn = await ctx.modelStep(`aeo-a${attempt}`, request)
    if (turn.usage) guard.record(request.model, turn.usage)
    if (turn.stopReason !== undefined && turn.stopReason !== null && turn.stopReason !== 'end_turn')
      throw new ModelStopped(turn.stopReason)
    try {
      return { type: AEO_RESULT, result: readAeoReply(turn.text, job.input) }
    } catch (error) {
      if (!(error instanceof AeoReplyInvalid)) throw error
      problems = error.problems
    }
  }
  throw new AeoReplyInvalid(problems)
}

export { agent as aeoAgent }
