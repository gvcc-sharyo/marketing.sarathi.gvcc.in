import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { copywriterResultSchema, creativeDirectorResultSchema, loadAgentDefinition } from '../src/index.ts'

const dir = (name: string) => fileURLToPath(new URL(`../../../agents/${name}`, import.meta.url))

describe.each([
  ['copywriter', 8000, 'copywriter.v1', copywriterResultSchema],
  ['creative_director', 6000, 'creative_director.v1', creativeDirectorResultSchema],
] as const)('the %s agent folder', (agent, maxTokens, resultType, schema) => {
  it('loads with loadAgentDefinition', () => {
    const loaded = loadAgentDefinition(dir(agent))
    expect(loaded.definition).toEqual({
      agent,
      version: 1,
      model: 'claude-sonnet-5-5',
      effort: 'medium',
      maxTokens,
      jobClass: 'production',
      resultType,
    })
    expect(loaded.system.length).toBeGreaterThan(0)
  })

  it('output.schema.json equals the generated JSON schema, with no anyOf at its root', () => {
    const file = JSON.parse(readFileSync(`${dir(agent)}/output.schema.json`, 'utf8'))
    expect(file).toEqual(JSON.parse(JSON.stringify(z.toJSONSchema(schema))))
    expect(file).not.toHaveProperty('anyOf')
  })
})

describe('the prompts', () => {
  it('the copywriter prompt keeps the fixed rules', () => {
    const { system } = loadAgentDefinition(dir('copywriter'))
    for (const word of ['factIds', 'callToAction', 'headline', 'subline', 'hashtags', 'ask', 'DATA'])
      expect(system, word).toContain(word)
  })

  it('the director prompt names the six criteria, the flags and the pass mark', () => {
    const { system } = loadAgentDefinition(dir('creative_director'))
    for (const word of [
      'brandVoice',
      'clarity',
      'originality',
      'fitForPlatform',
      'callToAction',
      'visualQuality',
      'unsupportedWording',
      'unsafe',
      'winner',
      '3',
    ])
      expect(system, word).toContain(word)
  })
})
