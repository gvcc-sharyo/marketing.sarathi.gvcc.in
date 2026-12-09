import { fileURLToPath } from 'node:url'
import {
  copywriterFactIssues,
  copywriterInputSchema,
  copywriterResultSchema,
  loadAgentDefinition,
  wrapData,
  type CopywriterInput,
  type LoadedAgent,
} from '@mkt/shared'
import { attemptTimeoutMs } from '../model-turns.ts'
import { ModelStopped, type ModelRequest } from '../model.ts'
import type { JobContext, JobHandler } from '../runner.ts'
import { DecisionReplyInvalid, ownerAnswersSection, section } from './request-parts.ts'
import { providerSchema } from './summary.ts'

export const COPYWRITER_DIR = fileURLToPath(new URL('../../../../agents/copywriter/', import.meta.url))

// The parts both content agents read: the brand, its facts, its safety rules, its voice, the owner's examples
// and the slot. Every text came from research, the owner or the owner's brief, so each is wrapped as data (AI-6).
export function contentDataParts(
  input: Pick<CopywriterInput, 'brandName' | 'facts' | 'rules' | 'voice' | 'examples' | 'slot'>,
): string[] {
  return [
    wrapData('brand_name', input.brandName),
    section(
      'Verified facts:',
      input.facts.map((fact) => wrapData('fact', fact.statement, { id: fact.id })),
    ),
    section(
      'Safety rules:',
      input.rules.map((rule) => wrapData('rule', rule.text, { kind: rule.kind })),
    ),
    input.voice === null ? 'No brand voice is given.' : wrapData('voice', input.voice),
    section(
      "The owner's examples of posts:",
      input.examples.map((example) => wrapData('example', example.text, { kind: example.kind })),
    ),
    section('The post to write:', [
      wrapData('slot', input.slot.topic, {
        channel: input.slot.channel,
        day: input.slot.day,
        theme: input.slot.theme,
      }),
    ]),
  ]
}

// The one place the copywriter request is built: the job handler sends it, and the evaluation sends the same
// one. The first two lines are fixed (the e2e stand-in model recognises the agent by the first). No tools, so
// it keeps structured output. After the brand's profile, facts, rules, voice, examples and slot, a change
// request carries the approver's comment and the post it is about; the owner's answers to the job's earlier
// agent questions follow as owner_answer data (JobContext.answers).
export function buildCopywriterRequest(
  agent: LoadedAgent,
  input: CopywriterInput,
  answers: JobContext['answers'],
): ModelRequest {
  const [brand, ...rest] = contentDataParts(input)
  const parts = [
    'Write the post variants.',
    `Today is ${input.today}.`,
    brand!,
    section(
      'The brand profile:',
      input.profile.map((item) =>
        wrapData('profile_item', item.value, { key: item.key, status: item.status }),
      ),
    ),
    ...rest,
  ]
  // The photos the post may use: id, product and description, as data (the owner typed them). Never bytes.
  if ((input.photos ?? []).length > 0)
    parts.push(
      section(
        "Photos of the brand's own library:",
        input.photos!.map((photo) => wrapData('photo', `${photo.subject}. ${photo.alt}`, { id: photo.id })),
      ),
    )
  if (input.change !== null)
    parts.push(
      wrapData('change_request', input.change.comment),
      wrapData('previous_post', input.change.previous),
    )
  const earlier = ownerAnswersSection(answers)
  if (earlier !== null) parts.push(earlier)
  return {
    model: agent.definition.model,
    system: agent.system,
    maxTokens: agent.definition.maxTokens,
    effort: agent.definition.effort,
    outputSchema: providerSchema(agent.outputSchema as Record<string, unknown>),
    messages: [{ role: 'user', content: parts.join('\n\n') }],
  }
}

const agent = loadAgentDefinition(COPYWRITER_DIR)

// One structured model call. The reply is also checked against the input: every cited fact is in the input, so a
// bad citation fails the attempt here and not only at the core. A forbidden word, a second call to action or an
// over-long caption is not refused here: the core drops that variant and has the copywriter write again with the
// reason, which keeps the good variants of the same reply. A reply that asks raises the question and the job waits for the
// answer; the variants are returned as the result.
export const copywriterHandler: JobHandler = async (ctx) => {
  const input = copywriterInputSchema.parse(ctx.input)
  const request = { ...buildCopywriterRequest(agent, input, ctx.answers), timeoutMs: attemptTimeoutMs(ctx) }
  const reply = await ctx.modelStep('copywriter', request)
  if (reply.stopReason !== undefined && reply.stopReason !== 'end_turn')
    throw new ModelStopped(reply.stopReason)
  let parsed: unknown
  try {
    parsed = JSON.parse(reply.text)
  } catch {
    throw new DecisionReplyInvalid('copywriter')
  }
  const result = copywriterResultSchema.safeParse(parsed)
  if (!result.success) throw new DecisionReplyInvalid('copywriter')
  if (copywriterFactIssues(result.data, input).length > 0) throw new DecisionReplyInvalid('copywriter')
  const { ask } = result.data
  if (ask !== null)
    return ctx.ask({ question: ask.text, why: ask.why, options: ask.options, suggested: ask.suggested })
  return { type: 'copywriter.v1', result: result.data }
}
