import { lookup } from 'node:dns/promises'
import https from 'node:https'
import { isPublicIPv4, photoUrlProblem, PHOTO_MAX_BYTES, productImageUrls, sniffPhoto } from '@mkt/shared'

// "Add from my website": the worker is the only part of the platform that reaches the internet, and it reaches
// only the brand's own host (and its subdomains) the core named. Every hop is judged by text first (https, no
// credentials, no port, the host), then its name is resolved here and every address must be public, and the
// connection is made to the address that was checked (so a name cannot change its answer between check and use).
// A redirect is followed by hand, at most three times, each hop judged the same way.

export class Refused extends Error {}

export interface Fetched {
  status: number
  headers: Record<string, string>
  body: Buffer
  // The body reached the limit and was cut off.
  truncated: boolean
}

export interface Transport {
  get(
    url: URL,
    address: string,
    options: { timeoutMs: number; maxBytes: number; accept: string },
  ): Promise<Fetched>
}

export interface SiteDeps {
  // The IPv4 addresses of a name (the egress network has no IPv6).
  resolve(host: string): Promise<string[]>
  transport: Transport
}

const MAX_REDIRECTS = 3
const TIMEOUT_MS = 10_000
export const PAGE_MAX_BYTES = 2 * 1_048_576

export const systemResolve = async (host: string): Promise<string[]> =>
  (await lookup(host, { all: true, family: 4 })).map((entry) => entry.address)

export const httpsTransport: Transport = {
  get(url, address, options) {
    return new Promise((resolve, reject) => {
      const request = https.request(
        {
          host: url.hostname,
          servername: url.hostname,
          port: 443,
          method: 'GET',
          path: url.pathname + url.search,
          headers: {
            host: url.hostname,
            accept: options.accept,
            'accept-encoding': 'identity',
            'user-agent': 'MarketingPlatformPhotoImport/1',
          },
          // The connection goes to the address that was checked, whatever the name says now.
          lookup: (_name, lookupOptions, callback) => {
            const wantsAll =
              typeof lookupOptions === 'object' &&
              lookupOptions !== null &&
              'all' in lookupOptions &&
              lookupOptions.all
            if (wantsAll)
              (callback as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [
                { address, family: 4 },
              ])
            else callback(null, address, 4)
          },
          timeout: options.timeoutMs,
        },
        (response) => {
          const chunks: Buffer[] = []
          let length = 0
          let truncated = false
          response.on('data', (chunk: Buffer) => {
            length += chunk.length
            if (length > options.maxBytes) {
              truncated = true
              response.destroy()
              return
            }
            chunks.push(chunk)
          })
          const done = () =>
            resolve({
              status: response.statusCode ?? 0,
              headers: Object.fromEntries(
                Object.entries(response.headers).map(([k, v]) => [
                  k,
                  Array.isArray(v) ? v.join(', ') : (v ?? ''),
                ]),
              ),
              body: Buffer.concat(chunks),
              truncated,
            })
          response.on('end', done)
          response.on('close', done)
          response.on('error', reject)
        },
      )
      request.on('timeout', () => request.destroy(new Error('timeout')))
      request.on('error', reject)
      request.setTimeout(options.timeoutMs)
      request.end()
    })
  },
}

export const defaultSite: SiteDeps = { resolve: systemResolve, transport: httpsTransport }

export interface Got {
  url: string
  contentType: string
  body: Buffer
}

export async function fetchOwnSite(
  rawUrl: string,
  ownHost: string,
  deps: SiteDeps,
  options: { maxBytes: number; accept: string },
): Promise<Got> {
  let current = rawUrl
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const problem = photoUrlProblem(current, ownHost)
    if (problem !== null) throw new Refused(problem)
    const url = new URL(current)
    let addresses: string[]
    try {
      addresses = await deps.resolve(url.hostname.replace(/\.$/, ''))
    } catch {
      throw new Refused('The website’s address could not be found.')
    }
    if (addresses.length === 0 || !addresses.every(isPublicIPv4))
      throw new Refused('The address does not lead to a public web server, so it was not opened.')
    let reply: Fetched
    try {
      reply = await deps.transport.get(url, addresses[0]!, { timeoutMs: TIMEOUT_MS, ...options })
    } catch {
      throw new Refused('The website did not answer in time.')
    }
    if (reply.status >= 300 && reply.status < 400) {
      const location = reply.headers.location
      if (!location) throw new Refused('The website sent us somewhere without saying where.')
      try {
        current = new URL(location, url).href
      } catch {
        throw new Refused('The website sent us to an address that is not valid.')
      }
      continue
    }
    if (reply.status !== 200) throw new Refused(`The website answered with an error (${reply.status}).`)
    const declared = Number(reply.headers['content-length'])
    if (reply.truncated || (Number.isFinite(declared) && declared > options.maxBytes))
      throw new Refused('The file is too large.')
    return {
      url: current,
      contentType: (reply.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase(),
      body: reply.body,
    }
  }
  throw new Refused('The website sent us round in circles.')
}

// ---- One import ----

export interface ImportJob {
  id: string
  brandId: string
  url: string
  host: string
}

export interface PhotoImportClient {
  claimPhotoImport(): Promise<ImportJob | null>
  photoCandidate(
    job: ImportJob,
    sourceUrl: string,
    bytes: Buffer,
  ): Promise<{ added: boolean; reason?: string }>
  finishPhotoImport(job: ImportJob, result: { failed: boolean; message: string }): Promise<void>
}

const MAX_NOTES = 3
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export async function runPhotoImport(
  job: ImportJob,
  client: PhotoImportClient,
  site: SiteDeps,
  log: (line: Record<string, unknown>) => void = () => undefined,
): Promise<void> {
  const notes: string[] = []
  let added = 0
  const offer = async (sourceUrl: string, bytes: Buffer): Promise<void> => {
    // The core checks again; looking here first only spares it junk.
    if (sniffPhoto(bytes) === null) {
      notes.push('One file was not a usable JPEG, PNG or WebP picture.')
      return
    }
    const outcome = await client.photoCandidate(job, sourceUrl, bytes)
    if (outcome.added) added += 1
    else if (outcome.reason) notes.push(outcome.reason)
  }
  try {
    const first = await fetchOwnSite(job.url, job.host, site, {
      maxBytes: PAGE_MAX_BYTES,
      accept: 'text/html,application/xhtml+xml,image/jpeg,image/png,image/webp',
    })
    if (first.contentType.startsWith('image/')) await offer(first.url, first.body)
    else if (first.contentType === 'text/html' || first.contentType === 'application/xhtml+xml') {
      const found = productImageUrls(first.body.toString('utf8'), first.url)
      if (found.length === 0) notes.push('That page names no product picture.')
      for (const address of found) {
        try {
          const image = await fetchOwnSite(address, job.host, site, {
            maxBytes: PHOTO_MAX_BYTES,
            accept: 'image/jpeg,image/png,image/webp',
          })
          if (!image.contentType.startsWith('image/')) notes.push('One address was not a picture.')
          else await offer(image.url, image.body)
        } catch (error) {
          if (!(error instanceof Refused)) throw error
          notes.push(error.message)
        }
      }
    } else notes.push('That address is neither a page nor a picture.')
    const head =
      added === 0
        ? 'No photo could be added from that address.'
        : `Found ${plural(added, 'photo', 'photos')} for you to check.`
    await client.finishPhotoImport(job, {
      failed: added === 0,
      message: [head, ...[...new Set(notes)].slice(0, MAX_NOTES)].join(' ').slice(0, 500),
    })
  } catch (error) {
    log({ event: 'photo_import_failed', error: error instanceof Error ? error.name : 'Error' })
    await client
      .finishPhotoImport(job, {
        failed: true,
        message: error instanceof Refused ? error.message : 'The website could not be read. Try again later.',
      })
      .catch(() => undefined)
  }
}

// The worker's poller: takes one waiting import at a time, quickly, since someone is waiting on the screen.
export function startPhotoImports(options: {
  client: PhotoImportClient
  site?: SiteDeps
  intervalSeconds?: number
  log: (line: Record<string, unknown>) => void
}): { stop(): void } {
  let busy = false
  const tick = async () => {
    if (busy) return
    busy = true
    try {
      for (let i = 0; i < 10; i++) {
        const job = await options.client.claimPhotoImport()
        if (job === null) break
        await runPhotoImport(job, options.client, options.site ?? defaultSite, options.log)
      }
    } catch (error) {
      options.log({ event: 'photo_import_poll_failed', error: error instanceof Error ? error.name : 'Error' })
    } finally {
      busy = false
    }
  }
  const timer = setInterval(() => void tick(), (options.intervalSeconds ?? 5) * 1000)
  timer.unref()
  return { stop: () => clearInterval(timer) }
}

// The core side of the three calls, over the worker's own secret. A refusal of one picture (400, 409) is an answer,
// not a failure of the import.
export function httpPhotoImportClient(baseUrl: string, workerSecret: string): PhotoImportClient {
  const headers = { authorization: `Worker ${workerSecret}` }
  const url = (path: string) => `${baseUrl}/api/v1/worker/photo-imports${path}`
  return {
    async claimPhotoImport() {
      const response = await fetch(url('/claim'), {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: '{}',
        signal: AbortSignal.timeout(15_000),
      })
      if (!response.ok) throw new Error(`claim ${response.status}`)
      const json = (await response.json()) as { import: ImportJob | null }
      return json.import
    },
    async photoCandidate(job, sourceUrl, bytes) {
      const response = await fetch(url(`/${job.id}/candidates`), {
        method: 'POST',
        headers: {
          ...headers,
          'content-type': 'application/octet-stream',
          'x-brand-id': job.brandId,
          'x-source-url': encodeURIComponent(sourceUrl),
        },
        body: new Uint8Array(bytes),
        signal: AbortSignal.timeout(30_000),
      })
      const json = (await response.json().catch(() => ({}))) as {
        added?: boolean
        reason?: string
        error?: { message?: string }
      }
      if (response.ok) return { added: json.added === true, ...(json.reason ? { reason: json.reason } : {}) }
      if (response.status === 400 || response.status === 409)
        return { added: false, reason: json.error?.message ?? 'The picture was not accepted.' }
      throw new Error(`candidate ${response.status}`)
    },
    async finishPhotoImport(job, result) {
      const response = await fetch(url(`/${job.id}/finish`), {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ brandId: job.brandId, ...result }),
        signal: AbortSignal.timeout(15_000),
      })
      if (!response.ok) throw new Error(`finish ${response.status}`)
    },
  }
}
