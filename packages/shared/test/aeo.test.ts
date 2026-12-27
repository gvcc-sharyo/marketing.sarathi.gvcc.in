import { describe, expect, it } from 'vitest'
import {
  aeoAgainstInput,
  aeoInputSchema,
  aeoItemSchema,
  aeoReplyProblems,
  aeoReplySchema,
  aeoStoredSchema,
  answerPayload,
  contentPayloadSchema,
  itemBody,
  itemTexts,
  type AeoInput,
  type AeoReply,
} from '../src/index.ts'

const F1 = '11111111-1111-4111-8111-111111111111'
const F2 = '22222222-2222-4222-8222-222222222222'
const F3 = '33333333-3333-4333-8333-333333333333'

const input = (over: Partial<AeoInput> = {}): AeoInput =>
  aeoInputSchema.parse({
    today: '2026-12-26',
    brandName: 'Brightside Dental',
    place: 'Kothrud, Pune',
    profile: [],
    facts: [
      { id: F1, statement: 'Brightside Dental is a dental clinic in Kothrud, Pune, open 9 am to 7 pm.' },
      { id: F2, statement: 'A first check-up with a cleaning costs 800 rupees.' },
      { id: F3, statement: 'The clinic offers teeth cleaning, braces and root canal treatment.' },
    ],
    rules: [{ kind: 'forbidden_claim', text: 'painless' }],
    report: {
      month: '2026-12',
      questions: [
        {
          question: 'Which dental clinic in Kothrud offers braces?',
          timesAsked: 3,
          timesNamed: 1,
          competitorsNamed: ['smilecare.in'],
          sitesCited: ['practo.com'],
        },
      ],
      findings: ['The home page has no description.'],
    },
    ...over,
  })

const definition = (over: Record<string, unknown> = {}) => ({
  shape: 'definition',
  title: 'What is Brightside Dental?',
  why: 'In 1 of 3 answers to a braces question your business was named.',
  factIds: [F1],
  text: 'Brightside Dental is a dental clinic in Kothrud, Pune, open 9 am to 7 pm.',
  ...over,
})
const reply = (over: Record<string, unknown> = {}): AeoReply =>
  aeoReplySchema.parse({
    items: [definition()],
    tasks: [
      {
        kind: 'directory',
        title: 'List the clinic on practo.com',
        reason: 'Answers to this question cited practo.com.',
      },
    ],
    needs: [],
    ...over,
  })
const problems = (r: AeoReply, i: AeoInput = input()) => aeoAgainstInput(r, i).map((p) => p.message)

describe('the answers reply', () => {
  it('takes each of the five shapes', () => {
    const shapes = [
      definition(),
      {
        shape: 'facts_card',
        title: 'Brightside Dental at a glance',
        why: 'Buyers ask where and when.',
        factIds: [F1, F2],
        rows: [
          { label: 'Where', value: 'Kothrud, Pune' },
          { label: 'Open', value: '9 am to 7 pm' },
          { label: 'First check-up', value: '800 rupees' },
        ],
      },
      {
        shape: 'steps',
        title: 'How to get a first check-up',
        why: 'Buyers ask how to start.',
        factIds: [F1, F2],
        steps: ['Visit the clinic in Kothrud.', 'Have the check-up and cleaning.', 'Pay 800 rupees.'],
      },
      {
        shape: 'comparison',
        title: 'Cleaning or braces',
        why: 'Buyers compare treatments.',
        factIds: [F3],
        options: [
          { name: 'Teeth cleaning', points: ['Offered at the clinic.'] },
          { name: 'Braces', points: ['Offered at the clinic.'] },
        ],
      },
      {
        shape: 'faq',
        title: 'Questions about Brightside Dental',
        why: 'Buyers ask these.',
        factIds: [F1, F2],
        pairs: [
          { question: 'Where is the clinic?', answer: 'In Kothrud, Pune.' },
          {
            question: 'What does a first check-up cost?',
            answer: 'A first check-up with a cleaning costs 800 rupees.',
          },
        ],
      },
    ]
    for (const item of shapes) expect(aeoItemSchema.safeParse(item).success).toBe(true)
    expect(problems(aeoReplySchema.parse({ items: shapes, tasks: [], needs: [] }))).toEqual([])
  })

  it('refuses an unknown shape, no cited fact, a fact cited with a wrong id, or too many items', () => {
    expect(aeoItemSchema.safeParse({ ...definition(), shape: 'poem' }).success).toBe(false)
    expect(aeoItemSchema.safeParse({ ...definition(), factIds: [] }).success).toBe(false)
    expect(aeoItemSchema.safeParse({ ...definition(), factIds: ['not-an-id'] }).success).toBe(false)
    const seven = Array.from({ length: 7 }, (_, i) => definition({ title: `Title ${i}` }))
    expect(aeoReplySchema.safeParse({ items: seven, tasks: [], needs: [] }).success).toBe(false)
  })

  it('reads a reply leniently where nothing is lost: an unknown key is dropped, a repeated fact is merged', () => {
    const item = aeoItemSchema.parse({ ...definition(), factIds: [F1, F1], note: 'extra' })
    expect(item.factIds).toEqual([F1])
    expect('note' in item).toBe(false)
    const reply = aeoReplySchema.parse({ items: [], tasks: [], needs: [], thoughts: 'x' })
    expect('thoughts' in reply).toBe(false)
  })

  it('allows short lists: two rows, two steps and one question', () => {
    const facts_card = {
      shape: 'facts_card',
      title: 'At a glance',
      why: 'Buyers ask.',
      factIds: [F1],
      rows: [
        { label: 'Where', value: 'Kothrud, Pune' },
        { label: 'Open', value: '9 am to 7 pm' },
      ],
    }
    const steps = {
      shape: 'steps',
      title: 'How',
      why: 'Buyers ask.',
      factIds: [F1],
      steps: ['Visit.', 'Pay.'],
    }
    const faq = {
      shape: 'faq',
      title: 'Question',
      why: 'Buyers ask.',
      factIds: [F1],
      pairs: [{ question: 'Where?', answer: 'Kothrud.' }],
    }
    for (const item of [facts_card, steps, faq]) expect(aeoItemSchema.safeParse(item).success).toBe(true)
  })

  it('reads a near-miss task kind as the nearest of ours, and an unknown one as other', () => {
    const kinds = [
      'review',
      'Google Business Profile',
      'directory listing',
      'forum answer',
      'quora',
      'banner ad',
    ].map(
      (kind) =>
        aeoReplySchema.parse({ items: [], tasks: [{ kind, title: 'T', reason: 'R' }], needs: [] }).tasks[0]!
          .kind,
    )
    expect(kinds).toEqual([
      'reviews',
      'business_profile',
      'directory',
      'forum_answer',
      'forum_answer',
      'other',
    ])
  })

  it('takes an empty reply as a valid way to decline, and does not repeat a title', () => {
    expect(aeoReplySchema.safeParse({ items: [], tasks: [], needs: [] }).success).toBe(true)
    expect(
      aeoReplySchema.safeParse({
        items: [],
        tasks: [],
        needs: [{ question: 'How long does a check-up take?', why: 'It would let us write the steps.' }],
      }).success,
    ).toBe(true)
    expect(
      aeoReplySchema.safeParse({
        items: [definition(), definition({ title: 'what is brightside dental?' })],
        tasks: [],
        needs: [],
      }).success,
    ).toBe(false)
  })

  it('refuses a hidden character and a line break in a one-line part', () => {
    expect(aeoItemSchema.safeParse(definition({ title: 'Two\nlines' })).success).toBe(false)
    expect(aeoItemSchema.safeParse(definition({ text: 'Hidden\u200Bcharacter here.' })).success).toBe(false)
  })
})

describe('what the reply says that the input does not bear out', () => {
  it('passes an item that rests on its facts, and a task that names a cited listing site', () => {
    expect(problems(reply())).toEqual([])
  })

  it('refuses a fact that was not given', () => {
    const r = reply({ items: [definition({ factIds: ['44444444-4444-4444-8444-444444444444'] })] })
    expect(problems(r)).toContain('this fact is not in the input')
  })

  it('refuses a number or quantity no cited fact holds, and allows one it does', () => {
    expect(problems(reply({ items: [definition({ text: 'The clinic has 12 chairs.' })] }))).toContain(
      'has a number that no cited fact holds',
    )
    expect(problems(reply({ items: [definition({ title: 'Over 10000 patients served' })] }))).toContain(
      'has a number that no cited fact holds',
    )
    // 800 is in F2, which this item does not cite: a number must be in a fact the item cites.
    expect(problems(reply({ items: [definition({ text: 'A check-up costs 800 rupees.' })] }))).toContain(
      'has a number that no cited fact holds',
    )
    expect(
      problems(reply({ items: [definition({ factIds: [F1, F2], text: 'A check-up costs 800 rupees.' })] })),
    ).toEqual([])
    expect(problems(reply({ items: [definition({ text: 'Thousands of patients visit.' })] }))).toContain(
      'has a quantity that no cited fact holds',
    )
  })

  it('refuses a claim no cited fact states (award, certificate, best, free)', () => {
    for (const text of [
      'The clinic won an award.',
      'We are the best dentists.',
      'The first visit is free.',
      'The clinic is certified.',
    ])
      expect(problems(reply({ items: [definition({ text })] }))).toContain(
        'makes a claim that no cited fact states',
      )
    const fact = input({
      facts: [{ id: F1, statement: 'The clinic won a city award for patient care in Kothrud, Pune.' }],
    })
    expect(problems(reply({ items: [definition({ text: 'The clinic won an award.' })] }), fact)).toEqual([])
  })

  it('refuses a promise of a result or of a place in search, in an item, a reason or a task', () => {
    for (const text of [
      'We will rank first on Google.',
      'A guaranteed result.',
      'Be on the first page of search.',
      '100% safe.',
    ])
      expect(problems(reply({ items: [definition({ text })] }))).toContain(
        'promises a result, a guarantee or a place in search',
      )
    expect(problems(reply({ items: [definition({ why: 'This will rank you higher.' })] }))).toContain(
      'promises a result, a guarantee or a place in search',
    )
    expect(
      problems(
        reply({
          tasks: [
            { kind: 'reviews', title: 'Ask for reviews', reason: 'You will be named by every assistant.' },
          ],
        }),
      ),
    ).toContain('promises a result, a guarantee or a place in search')
    expect(
      problems(
        reply({
          tasks: [{ kind: 'reviews', title: 'Ask for reviews', reason: 'Answers cited review sites.' }],
        }),
      ),
    ).toEqual([])
    expect(
      problems(
        reply({
          tasks: [
            { kind: 'reviews', title: 'Ask for reviews', reason: 'This is sure to be named and chosen.' },
          ],
        }),
      ),
    ).toContain('promises a result, a guarantee or a place in search')
  })

  it('never proposes llms.txt or markup, and never reads one answer as a trend', () => {
    for (const reason of [
      'Add an llms.txt file.',
      'Use schema markup so AI cites you.',
      'Your visibility is improving.',
    ])
      expect(problems(reply({ tasks: [{ kind: 'other', title: 'Do this', reason }] }))).toContain(
        'rests on something not shown to help, or reads one answer as a trend',
      )
  })

  it('refuses a word the business has ruled out and any competitor the report saw named', () => {
    expect(
      problems(reply({ items: [definition({ text: 'A painless clinic in Kothrud, Pune.' })] })),
    ).toContain('carries something the business has ruled out')
    expect(
      problems(reply({ items: [definition({ text: 'Better than smilecare.in in Kothrud, Pune.' })] })),
    ).toContain('names a competitor')
    expect(
      problems(
        reply({ tasks: [{ kind: 'directory', title: 'Do not copy Smilecare', reason: 'They are named.' }] }),
      ),
    ).toContain('names a competitor')
    // A listing site the assistants cited is not a competitor.
    expect(problems(reply())).toEqual([])
  })

  it('allows the report counts in a reason and a task, and nothing else', () => {
    expect(problems(reply({ items: [definition({ why: 'Named in 1 of 3 answers.' })] }))).toEqual([])
    expect(problems(reply({ items: [definition({ why: 'Named in 5 of 8 answers.' })] }))).toContain(
      'has a number that is neither measured nor in a cited fact',
    )
    expect(
      problems(
        reply({
          tasks: [{ kind: 'reviews', title: 'Ask 50 customers for reviews', reason: 'A few reviews help.' }],
        }),
      ),
    ).toContain('has a number that is neither measured nor a fact')
  })

  it('refuses an address no cited fact holds', () => {
    expect(
      problems(reply({ items: [definition({ text: 'Visit www.brightside-dental.example today.' })] })),
    ).toContain('has an address that no cited fact holds')
  })
})

describe('the stored item', () => {
  it('reads as plain paragraphs, lists and headings, in order', () => {
    const faq = aeoItemSchema.parse({
      shape: 'faq',
      title: 'Questions',
      why: 'Buyers ask these.',
      factIds: [F1],
      pairs: [
        { question: 'Where?', answer: 'Kothrud.' },
        { question: 'When?', answer: '9 am to 7 pm.' },
      ],
    })
    expect(itemBody(faq)).toEqual([
      { type: 'heading', level: 3, text: 'Where?' },
      { type: 'paragraph', text: 'Kothrud.' },
      { type: 'heading', level: 3, text: 'When?' },
      { type: 'paragraph', text: '9 am to 7 pm.' },
    ])
    expect(itemTexts(faq).map(([where]) => where)).toEqual([
      'title',
      'pairs.0.question',
      'pairs.0.answer',
      'pairs.1.question',
      'pairs.1.answer',
    ])
  })

  it('is a payload of kind answer_page with the facts it cites, with no target to publish to', () => {
    const payload = answerPayload(aeoItemSchema.parse(definition()), {
      brandId: '55555555-5555-4555-8555-555555555555',
      contentItemId: '66666666-6666-4666-8666-666666666666',
      facts: [{ id: F1, factHash: 'a'.repeat(64) }],
    })
    expect(contentPayloadSchema.safeParse(payload).success).toBe(true)
    expect(payload).toMatchObject({
      kind: 'answer_page',
      language: 'en',
      title: 'What is Brightside Dental?',
    })
    expect(payload.fact_refs).toEqual([{ fact_id: F1, text_hash: `sha256:${'a'.repeat(64)}` }])
    expect(payload.targets).toBeUndefined()
    expect(payload.links).toBeUndefined()
  })

  it('refuses an item whose fact is not in the context', () => {
    expect(() =>
      answerPayload(aeoItemSchema.parse(definition()), {
        brandId: '55555555-5555-4555-8555-555555555555',
        contentItemId: '66666666-6666-4666-8666-666666666666',
        facts: [],
      }),
    ).toThrow(/not in the context/)
  })

  it('keeps what was made, what to do, what is missing and what was turned away', () => {
    expect(
      aeoStoredSchema.safeParse({
        items: [{ itemId: F1, versionId: F2, shape: 'faq', title: 'Questions' }],
        tasks: [{ kind: 'reviews', title: 'Ask for reviews', reason: 'Why.' }],
        needs: [{ question: 'How long?', why: 'For the steps.' }],
        dropped: [{ title: 'A title', reason: 'It used a word the rules forbid.' }],
      }).success,
    ).toBe(true)
  })
})

describe('why a reply is not valid, for the evaluation record', () => {
  it('names the place and the rule, and never the model’s words', () => {
    const secret = 'ZZZ-secret-words'
    const long = 'x'.repeat(900)
    const problems = aeoReplyProblems(
      {
        items: [
          definition({ text: long }),
          definition({ title: 'Second', factIds: ['not-an-id'], why: secret }),
          { shape: 'poem', title: secret },
        ],
        tasks: [],
        needs: [],
      },
      input(),
    )
    const all = problems.join(' | ')
    expect(all).toContain('items.0.text: too long or too many (max 800)')
    expect(all).toContain('items.1.factIds.0')
    expect(all).not.toContain(secret)
    expect(all).not.toContain('xxx')
  })

  it('names the check of the words by its path and fixed sentence', () => {
    const problems = aeoReplyProblems(
      reply({ items: [definition({ text: 'The clinic has 12 chairs and won an award.' })] }),
      input(),
    )
    expect(problems).toContain('items.0.text: has a number that no cited fact holds')
    expect(problems).toContain('items.0.text: makes a claim that no cited fact states')
    expect(aeoReplyProblems(reply(), input())).toEqual([])
    expect(aeoReplyProblems('not json', input())).toEqual(['the reply is not a JSON object'])
  })
})
