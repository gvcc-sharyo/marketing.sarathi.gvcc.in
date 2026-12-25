import { describe, expect, it } from 'vitest'
import {
  checkExplanation,
  collectMeasuredNumbers,
  RULES,
  templateExplanation,
  type ExplainOutput,
  type Finding,
} from '../src/index.ts'

const finding = (id: string): Finding => ({
  id,
  severity: 'high',
  title: 'Your home page has no title.',
  evidence: { urls: ['https://example.com/'], value: null },
})
const findings = [
  finding('home_title_missing'),
  { ...finding('images_without_alt'), evidence: { urls: [], value: 14 } },
]
const measured = collectMeasuredNumbers({ score: 62, pagesRead: 23, findings, named: 3, cited: 1, asked: 10 })

const good: ExplainOutput = {
  summary: 'We read 23 pages. Your score is 62 out of 100, and AI assistants named you in 3 of 10 answers.',
  findings: [
    {
      id: 'home_title_missing',
      meaning: 'Search results have nothing to show for your home page.',
      action: 'Add a clear title to the home page.',
    },
    {
      id: 'images_without_alt',
      meaning: '14 images have no description.',
      action: 'Describe each image in a few words.',
    },
  ],
}

describe('checkExplanation', () => {
  it('accepts text that uses only measured numbers and known findings', () => {
    expect(checkExplanation(good, findings, measured)).toEqual([])
  })

  it('rejects a promise word', () => {
    const bad = { ...good, summary: 'Fixing this means you will rank first on Google.' }
    expect(checkExplanation(bad, findings, measured).join(' ')).toMatch(/forbidden/i)
    expect(
      checkExplanation({ ...good, summary: 'We guarantee more visits.' }, findings, measured).length,
    ).toBeGreaterThan(0)
    expect(
      checkExplanation({ ...good, summary: 'You reach the first page soon.' }, findings, measured).length,
    ).toBeGreaterThan(0)
  })

  it('rejects a number that was not measured', () => {
    const bad = { ...good, summary: 'We read 37 pages.' }
    expect(checkExplanation(bad, findings, measured).join(' ')).toMatch(/37/)
  })

  it('rejects a finding id that does not exist, and a finding left unexplained', () => {
    const unknown = { ...good, findings: [...good.findings, { id: 'made_up', meaning: 'x', action: 'y' }] }
    expect(checkExplanation(unknown, findings, measured).join(' ')).toMatch(/made_up/)
    const missing = { ...good, findings: good.findings.slice(0, 1) }
    expect(checkExplanation(missing, findings, measured).join(' ')).toMatch(/images_without_alt/)
  })
})

describe('templateExplanation', () => {
  it('covers every rule id and passes its own check', () => {
    const all = RULES.map((r) => finding(r.id))
    const out = templateExplanation(all)
    expect(out.findings.map((f) => f.id).sort()).toEqual(all.map((f) => f.id).sort())
    expect(
      checkExplanation(
        out,
        all,
        collectMeasuredNumbers({ score: 50, pagesRead: 10, findings: all, named: 0, cited: 0, asked: 10 }),
      ),
    ).toEqual([])
  })

  it.each([
    'Fixing these will improve your rankings.',
    'This is guaranteeing a better result.',
    'You will outrank your rivals.',
    'You will be at the top of Google.',
    'You can reach page one quickly.',
    'You will be number one in Pune.',
    'You will be #1 for film.',
  ])('refuses a promise worded as: %s', (summary) => {
    expect(checkExplanation({ ...good, summary }, findings, measured).join(' ')).toMatch(/forbidden/i)
  })
})
