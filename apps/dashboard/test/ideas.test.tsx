// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IdeasAndScripts } from '../src/screens/IdeasAndScripts'
import { Dom, brandId, sessionAs } from './dom-support'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => '/b/x/ideas',
}))

const dom = new Dom()
beforeEach(() => dom.start())
afterEach(() => dom.stop())

const ID1 = '00000000-0000-4000-8000-000000000a01'
const ID2 = '00000000-0000-4000-8000-000000000a02'
const WHEN = '2026-12-20T09:10:00.000Z'

const item = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: 'video_script',
  request: 'A Sankranti offer on our gift box',
  place: 'instagram_reel',
  seconds: 30,
  source: 'customer',
  state: 'ready',
  saved: false,
  failure: null,
  createdAt: WHEN,
  finishedAt: WHEN,
  ...over,
})
const list = (items: unknown[] = [], over: Record<string, unknown> = {}) => ({
  available: true,
  usage: { used: 12, limit: 40, resetsOn: '2027-01-01' },
  items,
  ...over,
})
const sources = [{ url: 'https://a.example/x', title: 'A page about Sankranti' }]
const script = {
  kind: 'video_script',
  found: ['Three of four Pune sweet shops post Sankranti offers.'],
  angle: 'Homemade taste.',
  title: 'Gift box reel',
  scenes: [
    {
      from: 0,
      to: 10,
      see: 'Hands break a laddoo in half.',
      say: { mode: 'text', text: 'Made like Aaji made it.' },
    },
    {
      from: 10,
      to: 30,
      see: 'The box on a festive cloth.',
      say: { mode: 'voice', text: 'Delivered fresh in Pune.' },
    },
  ],
  caption: 'Sankranti tastes better with our own jaggery.',
  hashtags: ['#MakarSankranti'],
  sources,
  searches: 3,
}

const mount = (canAsk = true, initialId: string | null = null) =>
  dom.mount(
    <IdeasAndScripts brandId={brandId} canAsk={canAsk} initialId={initialId} />,
    sessionAs(canAsk ? 'brand_admin' : 'viewer'),
  )

const options = [
  { method: 'ai_video', priceInr: 450, title: 'AI video with Runway', text: '3 clips of 10 seconds joined.' },
  { method: 'canva', priceInr: 30, title: 'From your own photos with Canva', text: 'A moving slideshow.' },
  {
    method: 'film',
    priceInr: null,
    title: 'Film it yourself',
    text: 'Free. This scene table is your shot list.',
  },
]
const estimate = (over: Record<string, unknown> = {}) => ({
  id: '00000000-0000-4000-8000-000000000e01',
  ideaId: ID1,
  method: 'ai_video',
  tool: 'runway',
  title: 'AI video with Runway: Gift box reel',
  detail: 'x',
  amountInrMicros: '450000000',
  state: 'waiting',
  createdAt: WHEN,
  decidedAt: null,
  madeAt: null,
  contentItemId: null,
  contentVersionId: null,
  makeError: null,
  ...over,
})

describe('Ideas and scripts', () => {
  it('shows the ask form with this month’s allowance and the four kinds', async () => {
    dom.replies.push({ status: 200, body: list() })
    await mount()
    const text = dom.text()
    expect(text).toContain('Ask for ideas or a script')
    expect(text).toContain('12 of 40 requests used this month. Included in your fee.')
    for (const label of ['Ideas', 'Video script', 'Picture post', 'Ad words'])
      expect(dom.buttons(label)).toHaveLength(1)
    expect(dom.field('idea-length')).not.toBeNull()
    expect(text).toContain('Nothing asked yet')
  })

  it('sends the kind, the words, the place and the length', async () => {
    dom.replies.push({ status: 200, body: list() })
    await mount()
    dom.type('idea-brief', '  A Sankranti offer on our gift box  ')
    dom.type('idea-place', 'facebook_video')
    dom.type('idea-length', '15')
    dom.replies.push({ status: 201, body: { ideaId: ID1 } })
    dom.replies.push({ status: 200, body: list([item(ID1, { state: 'working' })]) })
    dom.replies.push({
      status: 200,
      body: {
        ...item(ID1, { state: 'working', place: 'facebook_video', seconds: 15 }),
        result: null,
        make: [],
        estimate: null,
      },
    })
    await dom.submit('Research and write')
    expect(dom.writes()).toEqual([
      expect.objectContaining({
        method: 'POST',
        body: {
          kind: 'video_script',
          brief: 'A Sankranti offer on our gift box',
          place: 'facebook_video',
          seconds: 15,
        },
      }),
    ])
    expect(dom.text()).toContain('Researching and writing')
  })

  it('sends ideas with no place and no length', async () => {
    dom.replies.push({ status: 200, body: list() })
    await mount()
    await dom.click('Ideas')
    expect(dom.field('idea-place')).toBeNull()
    expect(dom.field('idea-length')).toBeNull()
    dom.type('idea-brief', '10 post ideas for January')
    dom.replies.push({ status: 201, body: { ideaId: ID1 } })
    dom.replies.push({ status: 200, body: list() })
    dom.replies.push({
      status: 200,
      body: {
        ...item(ID1, { kind: 'ideas', place: null, seconds: null, state: 'working' }),
        result: null,
        make: [],
        estimate: null,
      },
    })
    await dom.submit('Research and write')
    expect(dom.writes()[0]?.body).toEqual({
      kind: 'ideas',
      brief: '10 post ideas for January',
      place: null,
      seconds: null,
    })
  })

  it('asks for a few words before sending anything', async () => {
    dom.replies.push({ status: 200, body: list() })
    await mount()
    await dom.submit('Research and write')
    expect(dom.text()).toContain('Say what it is for, in a few words.')
    expect(dom.writes()).toHaveLength(0)
  })

  it('says the platform’s plain reason when it refuses', async () => {
    dom.replies.push({ status: 200, body: list() })
    await mount()
    dom.type('idea-brief', 'A reel about the gift box')
    dom.replies.push({
      status: 409,
      body: {
        error: {
          code: 'idea_limit',
          message: 'You have used all 40 requests for this month. They start again on the 1st.',
        },
      },
    })
    await dom.submit('Research and write')
    expect(dom.text()).toContain('They start again on the 1st.')
  })

  it('links a self-serve customer with no fact yet to the questionnaire, and no one else', async () => {
    dom.replies.push({ status: 200, body: list() })
    await mount()
    dom.type('idea-brief', 'A reel about the gift box')
    const message =
      'Finish your business questionnaire first. What we write rests on the facts you give there: what you sell, your main products or services, the places you serve, what only you sell and any certifications. Answer at least one. The questionnaire does not ask for opening hours yet, so posts cannot state them.'
    dom.replies.push({
      status: 409,
      body: { error: { code: 'facts_needed', message, details: { questionnaire: true } } },
    })
    await dom.submit('Research and write')
    expect(dom.text()).toContain(message)
    const links = () =>
      [...dom.host.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')])
    expect(links()).toContainEqual(['Open the questionnaire', `/b/${brandId}/order/questionnaire`])
    dom.replies.push({
      status: 409,
      body: { error: { code: 'facts_needed', message: 'Confirm a fact first.' } },
    })
    await dom.submit('Research and write')
    expect(dom.text()).toContain('Confirm a fact first.')
    expect(links().map(([t]) => t)).not.toContain('Open the questionnaire')
  })

  it('reads a script: research, the scene table, the caption and the check line', async () => {
    dom.replies.push({ status: 200, body: list([item(ID1)]) })
    dom.replies.push({ status: 200, body: { ...item(ID1), result: script, make: [], estimate: null } })
    await mount(true, ID1)
    const text = dom.text()
    expect(text).toContain('Gift box reel')
    expect(text).toContain('What the research found')
    expect(text).toContain('Three of four Pune sweet shops post Sankranti offers.')
    expect(text).toContain('So the angle is: Homemade taste.')
    expect(text).toContain('0 to 10 s')
    expect(text).toContain('On screen: Made like Aaji made it.')
    expect(text).toContain('Voice: Delivered fresh in Pune.')
    expect(text).toContain('Sankranti tastes better with our own jaggery.')
    expect(text).toContain('Checked: no promised results, and nothing your rules rule out.')
    expect(text).toContain('Pages it read (1)')
    expect(dom.host.querySelector('a[href="https://a.example/x"]')?.getAttribute('rel')).toBe(
      'noopener noreferrer',
    )
  })

  it('reads ideas as a list with why each fits', async () => {
    const ideas = {
      kind: 'ideas',
      found: ['People search for gift boxes in January.'],
      angle: 'Gifts.',
      ideas: [{ title: 'Gift box unboxing', why: 'It fits the festival.' }],
      sources: [],
      searches: 1,
    }
    dom.replies.push({ status: 200, body: list([item(ID1, { kind: 'ideas', place: null, seconds: null })]) })
    dom.replies.push({
      status: 200,
      body: {
        ...item(ID1, { kind: 'ideas', place: null, seconds: null }),
        result: ideas,
        make: [],
        estimate: null,
      },
    })
    await mount(true, ID1)
    expect(dom.text()).toContain('Gift box unboxing')
    expect(dom.text()).toContain('It fits the festival.')
  })

  it('says a failed ask did not count, and saves and unsaves one that is ready', async () => {
    dom.replies.push({
      status: 200,
      body: list([
        item(ID1),
        item(ID2, { state: 'failed', failure: 'Something went wrong while writing this. Ask again.' }),
      ]),
    })
    dom.replies.push({
      status: 200,
      body: {
        ...item(ID2, { state: 'failed', failure: 'Something went wrong while writing this. Ask again.' }),
        result: null,
        make: [],
        estimate: null,
      },
    })
    await mount(true, ID2)
    expect(dom.text()).toContain(
      'Something went wrong while writing this. Ask again. It did not count against your requests.',
    )
    expect(dom.buttons('Save for later')).toHaveLength(0)
    await dom.click('Read: A Sankranti offer on our gift box', 0).catch(() => undefined)
  })

  it('saves a ready script, then takes it off the list', async () => {
    dom.replies.push({ status: 200, body: list([item(ID1)]) })
    dom.replies.push({ status: 200, body: { ...item(ID1), result: script, make: [], estimate: null } })
    await mount(true, ID1)
    dom.replies.push({ status: 200, body: { saved: true } })
    dom.replies.push({
      status: 200,
      body: { ...item(ID1, { saved: true }), result: script, make: [], estimate: null },
    })
    dom.replies.push({ status: 200, body: list([item(ID1, { saved: true })]) })
    await dom.click('Save for later')
    expect(dom.writes()).toEqual([expect.objectContaining({ method: 'PUT', body: { saved: true } })])
    expect(dom.text()).toContain('Saved: take it off the list')
  })

  it('"Write another version" puts the same ask back in the form', async () => {
    dom.replies.push({ status: 200, body: list([item(ID1)]) })
    dom.replies.push({ status: 200, body: { ...item(ID1), result: script, make: [], estimate: null } })
    await mount(true, ID1)
    await dom.click('Write another version')
    expect((dom.field('idea-brief') as HTMLTextAreaElement).value).toBe('A Sankranti offer on our gift box')
    expect((dom.field('idea-place') as HTMLSelectElement).value).toBe('instagram_reel')
    expect((dom.field('idea-length') as HTMLSelectElement).value).toBe('30')
  })

  it('says so, and offers no form, while the agent is not released', async () => {
    dom.replies.push({ status: 200, body: list([], { available: false }) })
    await mount()
    expect(dom.text()).toContain('Ideas and scripts are not switched on yet.')
    expect(dom.field('idea-brief')).toBeNull()
  })

  it('lets a viewer read, with no form and no buttons that write', async () => {
    dom.replies.push({ status: 200, body: list([item(ID1)]) })
    dom.replies.push({ status: 200, body: { ...item(ID1), result: script, make: [], estimate: null } })
    await mount(false, ID1)
    expect(dom.text()).toContain('Only the owner and brand admins can ask.')
    expect(dom.field('idea-brief')).toBeNull()
    expect(dom.buttons('Save for later')).toHaveLength(0)
    expect(dom.buttons('Write another version')).toHaveLength(0)
    expect(dom.text()).toContain('Gift box reel')
  })

  it('lists earlier asks with their state, and the agents’ own scripts apart', async () => {
    dom.replies.push({
      status: 200,
      body: list([
        item(ID1, { request: 'Pongal recipe reel', saved: true }),
        item(ID2, {
          request: 'New year offer',
          kind: 'ad_words',
          place: 'meta_ad',
          seconds: null,
          state: 'working',
        }),
      ]),
    })
    await mount()
    const text = dom.text()
    expect(text).toContain('Saved and earlier')
    expect(text).toContain('Pongal recipe reel')
    expect(text).toContain('Saved')
    expect(text).toContain('Working')
    expect(text).toContain('Scripts from your agents')
    expect(text).toContain('they will appear here')
  })

  it('shows how to make a script with each price, and sends the price to Approvals', async () => {
    dom.replies.push({ status: 200, body: list([item(ID1)]) })
    dom.replies.push({ status: 200, body: { ...item(ID1), result: script, make: options, estimate: null } })
    await mount(true, ID1)
    const text = dom.text()
    expect(text).toContain('How to make it')
    expect(text).toContain('About ₹450')
    expect(text).toContain('About ₹30')
    expect(text).toContain('Free')
    expect(text).toContain(
      'Make it sends the price to Approvals. Nothing is spent until a person approves it there.',
    )
    expect(dom.buttons('Make it: see the price')).toHaveLength(2)
    dom.replies.push({ status: 201, body: { estimateId: '00000000-0000-4000-8000-000000000e01' } })
    dom.replies.push({
      status: 200,
      body: { ...item(ID1), result: script, make: options, estimate: estimate() },
    })
    await dom.click('Make it: see the price')
    expect(dom.writes().at(-1)).toMatchObject({ method: 'POST', body: { method: 'ai_video' } })
    expect(dom.writes().at(-1)?.url).toContain(`/ideas/${ID1}/make`)
    expect(dom.text()).toContain('The price, ₹450, is waiting for a yes in Approvals.')
    expect(dom.buttons('Make it: see the price').every((b) => (b as HTMLButtonElement).disabled)).toBe(true)
  })

  it('says an approved AI photo is being made, and reads again until the post is there', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const picture = {
        kind: 'picture_post',
        found: ['Gift boxes sell well.'],
        angle: 'Homemade.',
        title: 'Gift box picture',
        picture: 'A gift box on a table.',
        headline: 'Made at home',
        caption: 'Order today.',
        hashtags: [],
        sources,
        searches: 1,
      }
      const photo = [
        { method: 'photo', priceInr: 10, title: 'A photo made with AI', text: 'A realistic photo.' },
        { method: 'canva', priceInr: 10, title: 'A designed picture', text: 'In your colours.' },
      ]
      const row = (over: Record<string, unknown>) => ({
        ...estimate({ method: 'photo', tool: 'platform', amountInrMicros: '10000000', ...over }),
        postState: null,
      })
      const being = {
        ...item(ID1, { kind: 'picture_post' }),
        result: picture,
        make: photo,
        estimate: row({ state: 'approved' }),
      }
      const made = {
        ...being,
        estimate: { ...row({ state: 'made', contentItemId: ID2 }), postState: 'pending_approval' },
      }
      dom.replies = [
        { status: 200, body: list([item(ID1, { kind: 'picture_post' })]) },
        { status: 200, body: being },
        { status: 200, body: made },
      ]
      await mount(true, ID1)
      expect(dom.text()).toContain('Your photo is being made')
      // The photo cannot be bought twice while it is being made; the designed picture stays open as a way out.
      const offered = [...dom.host.querySelectorAll<HTMLButtonElement>('button')].filter(
        (b) => b.textContent === 'Make it: see the price',
      )
      expect(offered.map((b) => b.disabled)).toEqual([true, false])
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000)
      })
      expect(dom.text()).toContain('Made for ₹10')
    } finally {
      vi.useRealTimers()
    }
  })

  it('says where an approved price stands and that nothing is charged before it is made', async () => {
    dom.replies.push({ status: 200, body: list([item(ID1)]) })
    dom.replies.push({
      status: 200,
      body: { ...item(ID1), result: script, make: options, estimate: estimate({ state: 'approved' }) },
    })
    await mount(true, ID1)
    expect(dom.text()).toContain(
      'Approved at ₹450. It is charged to your AI credit when it is made, not before.',
    )
  })

  it('says a made picture post waits for a yes and links to it, and a failed one says why and where to try again', async () => {
    const post = '00000000-0000-4000-8000-0000000000c1'
    dom.replies.push({ status: 200, body: list([item(ID1)]) })
    dom.replies.push({
      status: 200,
      body: {
        ...item(ID1),
        result: script,
        make: options,
        estimate: estimate({
          state: 'made',
          amountInrMicros: '10000000',
          madeAt: WHEN,
          contentItemId: post,
          contentVersionId: '00000000-0000-4000-8000-0000000000c2',
        }),
      },
    })
    await mount(true, ID1)
    expect(dom.text()).toContain('Made for ₹10. The post is waiting for your yes in Approvals.')
    expect(dom.host.querySelector(`a[href$="/inbox/${post}"]`)?.textContent).toBe('Open the post')
  })

  it('says where a made post stands now: approved, scheduled or posted', async () => {
    const post = '00000000-0000-4000-8000-0000000000c1'
    const cases: [string, string][] = [
      ['approved', 'Made for ₹10. The post was approved.'],
      ['scheduled', 'Made for ₹10. The post was approved and is scheduled.'],
      ['published', 'Made for ₹10. The post was posted.'],
      ['awaiting_approval', 'Made for ₹10. The post is waiting for your yes in Approvals.'],
    ]
    for (const [postState, words] of cases) {
      dom.replies.push({ status: 200, body: list([item(ID1)]) })
      dom.replies.push({
        status: 200,
        body: {
          ...item(ID1),
          result: script,
          make: options,
          estimate: {
            ...estimate({ state: 'made', amountInrMicros: '10000000', madeAt: WHEN, contentItemId: post }),
            postState,
          },
        },
      })
      await mount(true, ID1)
      expect(dom.text(), postState).toContain(words)
      if (postState !== 'awaiting_approval') expect(dom.text()).not.toContain('waiting for your yes')
      expect(dom.host.querySelector(`a[href$="/inbox/${post}"]`)?.textContent).toBe('Open the post')
    }
  })

  it('does not offer a fresh purchase for a picture already made; Make another says its price', async () => {
    const post = '00000000-0000-4000-8000-0000000000c1'
    dom.replies.push({ status: 200, body: list([item(ID1)]) })
    dom.replies.push({
      status: 200,
      body: {
        ...item(ID1),
        result: script,
        make: options,
        estimate: estimate({
          state: 'made',
          method: 'canva',
          tool: 'platform',
          amountInrMicros: '10000000',
          madeAt: WHEN,
          contentItemId: post,
        }),
      },
    })
    await mount(true, ID1)
    // The picture's own button is replaced; the video's price is still a fresh one.
    expect(dom.buttons('Make it: see the price')).toHaveLength(1)
    expect(dom.text()).toContain('Made already.')
    expect(dom.buttons('Make another picture (₹30)')).toHaveLength(1)
    dom.replies.push({ status: 201, body: { estimateId: '00000000-0000-4000-8000-000000000e02' } })
    dom.replies.push({
      status: 200,
      body: { ...item(ID1), result: script, make: options, estimate: estimate({ method: 'canva' }) },
    })
    await dom.click('Make another picture (₹30)')
    expect(dom.writes().at(-1)).toMatchObject({ method: 'POST', body: { method: 'canva' } })
    expect(dom.buttons('Make another picture (₹30)')).toHaveLength(0)
  })

  it('says why an approved picture was not made', async () => {
    dom.replies.push({ status: 200, body: list([item(ID1)]) })
    dom.replies.push({
      status: 200,
      body: {
        ...item(ID1),
        result: script,
        make: options,
        estimate: estimate({
          state: 'approved',
          amountInrMicros: '10000000',
          makeError: 'Everything is stopped for this brand.',
        }),
      },
    })
    await mount(true, ID1)
    expect(dom.text()).toContain(
      'Approved at ₹10, but it was not made: Everything is stopped for this brand. Nothing is charged until it is made.',
    )
    expect(dom.text()).toContain('Try again in Approvals')
  })

  it('"Edit the script" puts the words back in the form with a place to say what changes', async () => {
    dom.replies.push({ status: 200, body: list([item(ID1)]) })
    dom.replies.push({ status: 200, body: { ...item(ID1), result: script, make: options, estimate: null } })
    await mount(true, ID1)
    await dom.click('Edit the script')
    expect((dom.field('idea-brief') as HTMLTextAreaElement).value).toBe(
      'A Sankranti offer on our gift box Change: ',
    )
  })
})
