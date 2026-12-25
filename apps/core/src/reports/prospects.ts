import { withBrand, type Pool } from '@mkt/db'
import { AppError } from '../errors.ts'
import type { AuditSink } from '../ports.ts'

// A prospect is a business known only by its website, before it buys: a brand of kind 'prospect' that holds
// reports and nothing else.
export interface ProspectItem {
  brandId: string
  name: string
  siteUrl: string | null
  latestScore: number | null
  latestAt: string | null
  state: 'open' | 'closed'
}

// The brand's slug is its site's host: lower case, letters and digits, other runs of characters become one '-'.
export function slugFromSite(siteUrl: string): string {
  let host: string
  try {
    host = new URL(siteUrl).hostname
  } catch {
    throw new AppError(400, 'invalid_request', 'That address does not start with https:// or http://')
  }
  const slug = host
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  if (slug === '') throw new AppError(400, 'invalid_request', 'That address has no website name in it.')
  return slug
}

async function prospectBySlug(
  pool: Pool,
  userId: string,
  slug: string,
): Promise<{ id: string; status: string } | null> {
  const found = await pool.query<{ id: string; status: string }>(
    'select id, status from app.prospects_for_platform_owner($1) where slug = $2',
    [userId, slug],
  )
  return found.rows[0] ?? null
}

export async function createProspect(
  pool: Pool,
  deps: { audit: AuditSink },
  input: { siteUrl: string; businessName: string; actor: { userId: string } },
): Promise<{ brandId: string }> {
  const slug = slugFromSite(input.siteUrl)
  let id: string
  try {
    const made = await pool.query<{ id: string }>('select app.create_prospect($1, $2) as id', [
      input.businessName,
      slug,
    ])
    id = made.rows[0]!.id
  } catch (error) {
    if ((error as { code?: string }).code === '23505') {
      const existing = await prospectBySlug(pool, input.actor.userId, slug)
      if (existing?.status === 'closed') {
        // Checking a closed prospect's website again opens it again, with its reports.
        await pool.query('select app.reopen_prospect($1)', [existing.id])
        await withBrand(pool, existing.id, (client) =>
          deps.audit.record(
            {
              action: 'prospect.reopened',
              actor: input.actor.userId,
              brandId: existing.id,
              subject: existing.id,
              outcome: 'success',
              detail: {},
            },
            client,
          ),
        )
        return { brandId: existing.id }
      }
      if (existing)
        throw new AppError(409, 'prospect_exists', 'This website is already in the prospects list.', {
          brandId: existing.id,
        })
      throw new AppError(409, 'slug_taken', 'A brand with this website name already exists.')
    }
    throw error
  }
  await withBrand(pool, id, (client) =>
    deps.audit.record(
      {
        action: 'prospect.created',
        actor: input.actor.userId,
        brandId: id,
        subject: id,
        outcome: 'success',
        detail: { slug },
      },
      client,
    ),
  )
  return { brandId: id }
}

export async function listProspects(pool: Pool, userId: string): Promise<ProspectItem[]> {
  const prospects = await pool.query<{ id: string; name: string; status: string }>(
    'select id, name, status from app.prospects_for_platform_owner($1)',
    [userId],
  )
  const items: ProspectItem[] = []
  for (const p of prospects.rows) {
    const latest = await withBrand(pool, p.id, async (client) => {
      const url = await client.query<{ site_url: string }>(
        'select site_url from app.site_report where brand_id = $1 order by created_at desc, id desc limit 1',
        [p.id],
      )
      const ready = await client.query<{ score: number | null; finished_at: Date | null }>(
        `select score, finished_at from app.site_report
          where brand_id = $1 and state = 'ready' order by created_at desc, id desc limit 1`,
        [p.id],
      )
      return { siteUrl: url.rows[0]?.site_url ?? null, ready: ready.rows[0] ?? null }
    })
    items.push({
      brandId: p.id,
      name: p.name,
      siteUrl: latest.siteUrl,
      latestScore: latest.ready?.score ?? null,
      latestAt: latest.ready?.finished_at ? latest.ready.finished_at.toISOString() : null,
      state: p.status === 'closed' ? 'closed' : 'open',
    })
  }
  return items
}

export async function closeProspect(
  pool: Pool,
  deps: { audit: AuditSink },
  input: { brandId: string; actor: { userId: string } },
): Promise<void> {
  try {
    await pool.query('select app.close_prospect($1)', [input.brandId])
  } catch (error) {
    if ((error as { code?: string }).code === '22023') {
      throw new AppError(409, 'not_a_prospect', 'Only a prospect can be closed here.')
    }
    throw error
  }
  await withBrand(pool, input.brandId, (client) =>
    deps.audit.record(
      {
        action: 'prospect.closed',
        actor: input.actor.userId,
        brandId: input.brandId,
        subject: input.brandId,
        outcome: 'success',
        detail: {},
      },
      client,
    ),
  )
}
