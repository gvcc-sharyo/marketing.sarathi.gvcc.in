import { fileURLToPath } from 'node:url'
import {
  creativeDirectorReviewIssues,
  creativeDirectorInputSchema,
  creativeDirectorResultSchema,
  loadAgentDefinition,
  tidyDirectorReply,
  wrapData,
  type CreativeDirectorInput,
  type LoadedAgent,
} from '@mkt/shared'
import { attemptTimeoutMs } from '../model-turns.ts'
import { ModelStopped, type ModelRequest } from '../model.ts'
import type { JobHandler } from '../runner.ts'
import { contentDataParts } from './copywriter.ts'
import { DecisionReplyInvalid, section } from './request-parts.ts'
import { providerSchema } from './summary.ts'

export const CREATIVE_DIRECTOR_DIR = fileURLToPath(
  new URL('../../../../agents/creative_director/', import.meta.url),
)

// The one place the creative director request is built: the job handler sends it, and the evaluation sends the
// same one. The first two lines are fixed (the e2e stand-in model recognises the agent by the first). No tools.
// The brand's facts, rules, voice, examples and the slot are data, and so is each variant (its text was written
// by a model over untrusted text): a variant is wrapped with its index as the reply must name it.
export function buildCreativeDirectorRequest(agent: LoadedAgent, input: CreativeDirectorInput): ModelRequest {
  const parts = [
    'Review the post variants.',
    `Today is ${input.today}.`,
    ...contentDataParts(input),
    // The provider does not enforce the number of reviews: left alone, the model now and then adds a placeholder one.
    `There are ${input.variants.length} variants, indexes 0 to ${input.variants.length - 1}. Reply with exactly ${input.variants.length} reviews, one for each index, and no other review.`,
    section(
      'The variants to review:',
      input.variants.map((variant, index) =>
        wrapData('variant', JSON.stringify(variant), { index: String(index) }),
      ),
    ),
  ]
  return {
    model: agent.definition.model,
    system: agent.system,
    maxTokens: agent.definition.maxTokens,
    effort: agent.definition.effort,
    outputSchema: providerSchema(agent.outputSchema as Record<string, unknown>),
    messages: [{ role: 'user', content: parts.join('\n\n') }],
  }
}

const agent = loadAgentDefinition(CREATIVE_DIRECTOR_DIR)

// One structured model call. The reply is also checked against the input: every variant reviewed once and a winner
// that is one of them. A winner that is flagged or scores under the pass mark is not refused here: the core reads it
// as "no winner" and has the post written again with the director's notes.
export const creativeDirectorHandler: JobHandler = async (ctx) => {
  const input = creativeDirectorInputSchema.parse(ctx.input)
  const request = { ...buildCreativeDirectorRequest(agent, input), timeoutMs: attemptTimeoutMs(ctx) }
  const reply = await ctx.modelStep('creative_director', request)
  if (reply.stopReason !== undefined && reply.stopReason !== 'end_turn')
    throw new ModelStopped(reply.stopReason)
  let parsed: unknown
  try {
    parsed = JSON.parse(reply.text)
  } catch {
    throw new DecisionReplyInvalid('creative director')
  }
  const result = creativeDirectorResultSchema.safeParse(tidyDirectorReply(parsed, input.variants.length))
  if (!result.success) throw new DecisionReplyInvalid('creative director')
  if (creativeDirectorReviewIssues(result.data, input).length > 0)
    throw new DecisionReplyInvalid('creative director')
  return { type: 'creative_director.v1', result: result.data }
}
