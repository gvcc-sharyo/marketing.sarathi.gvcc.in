import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { copywriterResultSchema, creativeDirectorResultSchema, loadAgentDefinition } from '../src/index.ts'

const dir = (name: string) => fileURLToPath(new URL(`../../../agents/${name}`, import.meta.url))

describe.each([
  ['copywriter', 3, 8000, 'copywriter.v1', copywriterResultSchema],
  ['creative_director', 1, 6000, 'creative_director.v1', creativeDirectorResultSchema],
] as const)('the %s agent folder', (agent, version, maxTokens, resultType, schema) => {
  it('loads with loadAgentDefinition', () => {
    const loaded = loadAgentDefinition(dir(agent))
    expect(loaded.definition).toEqual({
      agent,
      version,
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

describe('the creative director reply shape', () => {
  // A text value that is the last key of an object sometimes ends in a stray `}` in the model's constrained
  // output, and the object (or the reviews array) is cut short. Live evidence: M13 director format runs.
  it('never puts a text field last in an object', () => {
    const file = JSON.parse(readFileSync(`${dir('creative_director')}/output.schema.json`, 'utf8'))
    const lastTextKeys: string[] = []
    const walk = (node: unknown, path: string): void => {
      if (node === null || typeof node !== 'object') return
      const n = node as Record<string, unknown>
      const props = n.properties as Record<string, { type?: unknown }> | undefined
      if (props) {
        const keys = Object.keys(props)
        const last = keys[keys.length - 1]!
        if (props[last]!.type === 'string') lastTextKeys.push(`${path}.${last}`)
        for (const k of keys) walk(props[k], `${path}.${k}`)
      }
      if (n.items) walk(n.items, `${path}[]`)
    }
    walk(file, '$')
    expect(lastTextKeys).toEqual([])
  })

  it('the zod result schema writes its keys in the same order as the stored schema', () => {
    const generated = JSON.parse(JSON.stringify(z.toJSONSchema(creativeDirectorResultSchema)))
    const file = JSON.parse(readFileSync(`${dir('creative_director')}/output.schema.json`, 'utf8'))
    expect(Object.keys(file.properties)).toEqual(Object.keys(generated.properties))
    expect(Object.keys(file.properties.reviews.items.properties)).toEqual(
      Object.keys(generated.properties.reviews.items.properties),
    )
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
