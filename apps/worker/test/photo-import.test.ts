import { describe, expect, it } from 'vitest'
import { makeJpeg, makePng } from '../../../packages/shared/test/photo-fixtures.ts'
import {
  fetchOwnSite,
  Refused,
  runPhotoImport,
  type Fetched,
  type ImportJob,
  type PhotoImportClient,
  type SiteDeps,
} from '../src/photo-import.ts'

// The worker is the only part that touches the internet. These tests give it a fake resolver and a fake transport
// and watch what it refuses: nothing reaches the network.

const html = (body: string) => Buffer.from(`<html><head>${body}</head><body></body></html>`)
const reply = (over: Partial<Fetched> & { body: Buffer }): Fetched => ({
  status: 200,
  headers: { 'content-type': 'text/html' },
  truncated: false,
  ...over,
})

function site(routes: Record<string, Fetched>, dns: Record<string, string[]> = {}) {
  const calls: { url: string; address: string }[] = []
  const deps: SiteDeps = {
    resolve: async (host) => dns[host] ?? ['93.184.216.34'],
    transport: {
      async get(url, address) {
        calls.push({ url: url.href, address })
        const found = routes[url.href]
        if (!found) return reply({ status: 404, body: Buffer.alloc(0) })
        return found
      },
    },
  }
  return { deps, calls }
}
const OPTS = { maxBytes: 1_500_000, accept: 'image/jpeg' }
const jpeg = (over: Partial<Fetched> = {}) =>
  reply({ headers: { 'content-type': 'image/jpeg' }, body: makeJpeg(), ...over })

describe('fetching from the brand own website', () => {
  it('fetches an image of the own host and its subdomains, connecting to the address it checked', async () => {
    const { deps, calls } = site({
      'https://aztek.example/a.jpg': jpeg(),
      'https://cdn.aztek.example/b.jpg': jpeg(),
    })
    expect((await fetchOwnSite('https://aztek.example/a.jpg', 'aztek.example', deps, OPTS)).contentType).toBe(
      'image/jpeg',
    )
    await fetchOwnSite('https://cdn.aztek.example/b.jpg', 'aztek.example', deps, OPTS)
    expect(calls.map((c) => c.address)).toEqual(['93.184.216.34', '93.184.216.34'])
  })

  it.each([
    ['http://aztek.example/a.jpg', 'not https'],
    ['https://evil.example/a.jpg', 'another host'],
    ['https://aztek.example.evil.example/a.jpg', 'a look-alike host'],
    ['https://user:pw@aztek.example/a.jpg', 'credentials'],
    ['https://aztek.example:8443/a.jpg', 'a port'],
    ['https://127.0.0.1/a.jpg', 'an address, not a name'],
    ['file:///etc/passwd', 'a file'],
  ])('refuses %s (%s) before any connection', async (address) => {
    const { deps, calls } = site({})
    await expect(fetchOwnSite(address, 'aztek.example', deps, OPTS)).rejects.toBeInstanceOf(Refused)
    expect(calls).toEqual([])
  })

  it.each([
    ['10.0.0.5'],
    ['127.0.0.1'],
    ['169.254.169.254'],
    ['192.168.1.9'],
    ['172.16.0.1'],
    ['100.64.0.1'],
    ['0.0.0.0'],
  ])('refuses a name that resolves to the private address %s', async (address) => {
    const { deps, calls } = site({ 'https://aztek.example/a.jpg': jpeg() }, { 'aztek.example': [address] })
    await expect(fetchOwnSite('https://aztek.example/a.jpg', 'aztek.example', deps, OPTS)).rejects.toThrow(
      /public web server/,
    )
    expect(calls).toEqual([])
  })

  it('refuses a name when any one of its addresses is private', async () => {
    const { deps, calls } = site({}, { 'aztek.example': ['93.184.216.34', '10.0.0.5'] })
    await expect(
      fetchOwnSite('https://aztek.example/a.jpg', 'aztek.example', deps, OPTS),
    ).rejects.toBeInstanceOf(Refused)
    expect(calls).toEqual([])
  })

  it('follows a redirect inside the own site and judges every hop', async () => {
    const { deps } = site({
      'https://aztek.example/old.jpg': reply({
        status: 301,
        headers: { location: '/new.jpg' },
        body: Buffer.alloc(0),
      }),
      'https://aztek.example/new.jpg': jpeg(),
    })
    expect((await fetchOwnSite('https://aztek.example/old.jpg', 'aztek.example', deps, OPTS)).url).toBe(
      'https://aztek.example/new.jpg',
    )
  })

  it.each([
    ['https://evil.example/x.jpg'],
    ['http://aztek.example/x.jpg'],
    ['https://169.254.169.254/latest'],
  ])('refuses a redirect to %s', async (target) => {
    const { deps, calls } = site({
      'https://aztek.example/old.jpg': reply({
        status: 302,
        headers: { location: target },
        body: Buffer.alloc(0),
      }),
    })
    await expect(
      fetchOwnSite('https://aztek.example/old.jpg', 'aztek.example', deps, OPTS),
    ).rejects.toBeInstanceOf(Refused)
    expect(calls).toHaveLength(1)
  })

  it('stops a redirect loop and an error answer', async () => {
    const loop = reply({
      status: 302,
      headers: { location: 'https://aztek.example/a.jpg' },
      body: Buffer.alloc(0),
    })
    const { deps } = site({ 'https://aztek.example/a.jpg': loop })
    await expect(fetchOwnSite('https://aztek.example/a.jpg', 'aztek.example', deps, OPTS)).rejects.toThrow(
      /circles/,
    )
    await expect(fetchOwnSite('https://aztek.example/none.jpg', 'aztek.example', deps, OPTS)).rejects.toThrow(
      /404/,
    )
  })

  it('refuses a file over the limit, declared or cut off', async () => {
    const declared = site({
      'https://aztek.example/a.jpg': jpeg({
        headers: { 'content-type': 'image/jpeg', 'content-length': '9999999' },
      }),
    })
    await expect(
      fetchOwnSite('https://aztek.example/a.jpg', 'aztek.example', declared.deps, OPTS),
    ).rejects.toThrow(/too large/)
    const cut = site({ 'https://aztek.example/a.jpg': jpeg({ truncated: true }) })
    await expect(
      fetchOwnSite('https://aztek.example/a.jpg', 'aztek.example', cut.deps, OPTS),
    ).rejects.toThrow(/too large/)
  })

  it('says so when the transport fails or the name cannot be found', async () => {
    const down: SiteDeps = {
      resolve: async () => ['93.184.216.34'],
      transport: { get: async () => Promise.reject(new Error('ECONNRESET')) },
    }
    await expect(fetchOwnSite('https://aztek.example/a.jpg', 'aztek.example', down, OPTS)).rejects.toThrow(
      /did not answer/,
    )
    const nameless: SiteDeps = {
      resolve: async () => Promise.reject(new Error('ENOTFOUND')),
      transport: down.transport,
    }
    await expect(
      fetchOwnSite('https://aztek.example/a.jpg', 'aztek.example', nameless, OPTS),
    ).rejects.toThrow(/could not be found/)
  })
})

describe('one import', () => {
  const job: ImportJob = {
    id: 'i1',
    brandId: 'b1',
    url: 'https://aztek.example/product/x',
    host: 'aztek.example',
  }
  function recorder() {
    const given: { url: string; bytes: Buffer }[] = []
    let finished: { failed: boolean; message: string } | null = null
    const client: PhotoImportClient = {
      claimPhotoImport: async () => null,
      photoCandidate: async (_job, url, bytes) => {
        given.push({ url, bytes })
        return { added: true }
      },
      finishPhotoImport: async (_job, result) => {
        finished = result
      },
    }
    return { client, given, finished: () => finished }
  }

  it('reads the product pictures of a page, hands each to the core and reports in words', async () => {
    const page = html(
      `<meta property="og:image" content="https://aztek.example/img/a.jpg"><script type="application/ld+json">${JSON.stringify({ '@type': 'Product', image: ['https://cdn.aztek.example/b.png', 'https://evil.example/c.jpg'] })}</script>`,
    )
    const { deps, calls } = site({
      'https://aztek.example/product/x': reply({ body: page }),
      'https://aztek.example/img/a.jpg': jpeg(),
      'https://cdn.aztek.example/b.png': reply({ headers: { 'content-type': 'image/png' }, body: makePng() }),
    })
    const r = recorder()
    await runPhotoImport(job, r.client, deps)
    expect(r.given.map((g) => g.url)).toEqual([
      'https://aztek.example/img/a.jpg',
      'https://cdn.aztek.example/b.png',
    ])
    expect(r.finished()).toMatchObject({ failed: false, message: expect.stringMatching(/^Found 2 photos/) })
    expect(calls.map((c) => c.url)).not.toContain('https://evil.example/c.jpg')
  })

  it('takes a picture address directly, and fails in words for a page with nothing to take', async () => {
    const direct = site({ 'https://aztek.example/product/x': jpeg() })
    const a = recorder()
    await runPhotoImport(job, a.client, direct.deps)
    expect(a.given).toHaveLength(1)

    const empty = site({ 'https://aztek.example/product/x': reply({ body: html('<title>none</title>') }) })
    const b = recorder()
    await runPhotoImport(job, b.client, empty.deps)
    expect(b.finished()).toMatchObject({
      failed: true,
      message: expect.stringMatching(/No photo could be added.*names no product picture/),
    })
  })

  it('ends the import as failed, with the reason, when the page is refused or the core is unreachable', async () => {
    const refused = site({}, { 'aztek.example': ['10.0.0.5'] })
    const a = recorder()
    await runPhotoImport(job, a.client, refused.deps)
    expect(a.finished()).toMatchObject({ failed: true, message: expect.stringMatching(/public web server/) })

    const ok = site({ 'https://aztek.example/product/x': jpeg() })
    const unreachable: PhotoImportClient = {
      ...recorder().client,
      photoCandidate: async () => Promise.reject(new Error('core down')),
    }
    const b = recorder()
    await runPhotoImport(job, { ...unreachable, finishPhotoImport: b.client.finishPhotoImport }, ok.deps)
    expect(b.finished()).toMatchObject({ failed: true })
  })

  it('does not pass junk to the core', async () => {
    const { deps } = site({
      'https://aztek.example/product/x': reply({
        headers: { 'content-type': 'image/jpeg' },
        body: Buffer.from('<svg onload=x>'),
      }),
    })
    const r = recorder()
    await runPhotoImport(job, r.client, deps)
    expect(r.given).toEqual([])
    expect(r.finished()).toMatchObject({ failed: true })
  })
})

describe('the brand image host', () => {
  const IMG = 'pub-abc123.r2.dev'
  const withHost = { ...OPTS, imageHost: IMG }

  it('fetches a picture from exactly the image host, connecting to the address it checked', async () => {
    const { deps, calls } = site({ [`https://${IMG}/a.jpg`]: jpeg() })
    const got = await fetchOwnSite(`https://${IMG}/a.jpg`, 'aztek.example', deps, withHost)
    expect(got.contentType).toBe('image/jpeg')
    expect(calls).toEqual([{ url: `https://${IMG}/a.jpg`, address: '93.184.216.34' }])
  })

  it.each([
    [`https://x.${IMG}/a.jpg`, 'a name under the image host'],
    ['https://pub-other.r2.dev/a.jpg', 'another host of the same platform'],
    [`https://${IMG}:8443/a.jpg`, 'a port'],
    [`http://${IMG}/a.jpg`, 'plain http'],
    [`https://u:p@${IMG}/a.jpg`, 'credentials'],
  ])('refuses %s (%s) before any connection', async (address) => {
    const { deps, calls } = site({})
    await expect(fetchOwnSite(address, 'aztek.example', deps, withHost)).rejects.toBeInstanceOf(Refused)
    expect(calls).toEqual([])
  })

  it('refuses the image host when none is set, and for a page', async () => {
    const { deps, calls } = site({ [`https://${IMG}/a.jpg`]: jpeg() })
    await expect(fetchOwnSite(`https://${IMG}/a.jpg`, 'aztek.example', deps, OPTS)).rejects.toBeInstanceOf(
      Refused,
    )
    const runJob: ImportJob = {
      id: 'i',
      brandId: 'b',
      url: `https://${IMG}/page`,
      host: 'aztek.example',
      imageHost: IMG,
    }
    let finished: { failed: boolean; message: string } | null = null
    await runPhotoImport(
      runJob,
      {
        claimPhotoImport: async () => null,
        photoCandidate: async () => ({ added: true }),
        finishPhotoImport: async (_j, r) => {
          finished = r
        },
      },
      deps,
    )
    expect(finished).toMatchObject({ failed: true, message: expect.stringMatching(/own website/) })
    expect(calls).toEqual([])
  })

  it('judges every hop: a redirect from the image host stays on that exact host', async () => {
    const away = site({
      [`https://${IMG}/a.jpg`]: reply({
        status: 302,
        headers: { location: 'https://aztek.example/b.jpg' },
        body: Buffer.alloc(0),
      }),
      'https://aztek.example/b.jpg': jpeg(),
    })
    await expect(fetchOwnSite(`https://${IMG}/a.jpg`, 'aztek.example', away.deps, withHost)).rejects.toThrow(
      /another host/,
    )
    const sibling = site({
      [`https://${IMG}/a.jpg`]: reply({
        status: 302,
        headers: { location: 'https://pub-other.r2.dev/b.jpg' },
        body: Buffer.alloc(0),
      }),
    })
    await expect(
      fetchOwnSite(`https://${IMG}/a.jpg`, 'aztek.example', sibling.deps, withHost),
    ).rejects.toBeInstanceOf(Refused)
    const same = site({
      [`https://${IMG}/a.jpg`]: reply({
        status: 301,
        headers: { location: `/b.jpg` },
        body: Buffer.alloc(0),
      }),
      [`https://${IMG}/b.jpg`]: jpeg(),
    })
    expect((await fetchOwnSite(`https://${IMG}/a.jpg`, 'aztek.example', same.deps, withHost)).url).toBe(
      `https://${IMG}/b.jpg`,
    )
  })

  it('refuses a name of the image host that resolves to a private address', async () => {
    const { deps } = site({ [`https://${IMG}/a.jpg`]: jpeg() }, { [IMG]: ['10.0.0.5'] })
    await expect(fetchOwnSite(`https://${IMG}/a.jpg`, 'aztek.example', deps, withHost)).rejects.toThrow(
      /public web server/,
    )
  })

  it('imports the pictures of an own-site page that are kept on the image host, with a stand-in', async () => {
    const page = html(
      `<meta property="og:image" content="https://${IMG}/a.jpg"><meta property="og:image" content="https://elsewhere.example/c.jpg">`,
    )
    const { deps, calls } = site({
      'https://aztek.example/product/x': reply({ body: page }),
      [`https://${IMG}/a.jpg`]: jpeg(),
    })
    const given: string[] = []
    let finished: { failed: boolean; message: string } | null = null
    await runPhotoImport(
      {
        id: 'i',
        brandId: 'b',
        url: 'https://aztek.example/product/x',
        host: 'aztek.example',
        imageHost: IMG,
      },
      {
        claimPhotoImport: async () => null,
        photoCandidate: async (_j, url) => {
          given.push(url)
          return { added: true }
        },
        finishPhotoImport: async (_j, r) => {
          finished = r
        },
      },
      deps,
    )
    expect(given).toEqual([`https://${IMG}/a.jpg`])
    expect(finished).toMatchObject({ failed: false, message: expect.stringMatching(/^Found 1 photo/) })
    expect(calls.map((c) => c.url)).not.toContain('https://elsewhere.example/c.jpg')
  })
})

describe('deadlines and the body', () => {
  it('ends a fetch whose transport never answers, and says so in words', async () => {
    const deps: SiteDeps = {
      resolve: async () => ['93.184.216.34'],
      transport: { get: () => new Promise<Fetched>(() => undefined) },
    }
    const controller = new AbortController()
    const started = Date.now()
    const pending = fetchOwnSite('https://aztek.example/a.jpg', 'aztek.example', deps, {
      ...OPTS,
      signal: controller.signal,
    })
    setTimeout(() => controller.abort(), 20)
    await expect(pending).rejects.toThrow(/did not answer/)
    expect(Date.now() - started).toBeLessThan(2_000)
  })

  it('refuses a body that is not the length the server declared', async () => {
    const { deps } = site({
      'https://aztek.example/a.jpg': jpeg({
        headers: { 'content-type': 'image/jpeg', 'content-length': '999999' },
      }),
    })
    await expect(fetchOwnSite('https://aztek.example/a.jpg', 'aztek.example', deps, OPTS)).rejects.toThrow(
      /whole/,
    )
  })
})

describe('reading a hostile page', () => {
  it('finds the data block by scanning, in time, on a page built to make a pattern backtrack', async () => {
    const { productImageUrls } = await import('@mkt/shared')
    const evil = '<script type="application/ld+json">' + '<script '.repeat(20_000) + 'x'
    const started = Date.now()
    expect(productImageUrls(evil, 'https://aztek.example/')).toEqual([])
    expect(Date.now() - started).toBeLessThan(1_000)
    const ok =
      '<SCRIPT TYPE="application/ld+json">' +
      JSON.stringify({ '@type': 'Product', image: 'https://aztek.example/a.jpg' }) +
      '</SCRIPT><script>var x = 1</script>'
    expect(productImageUrls(ok, 'https://aztek.example/')).toEqual(['https://aztek.example/a.jpg'])
  })
})
