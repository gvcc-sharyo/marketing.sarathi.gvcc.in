import { withBrand, type Pool } from '@mkt/db'
import { z } from 'zod'
import { brandContextOf } from '../access/brand-access.ts'
import type { RouteTable } from '../access/routes.ts'
import { grantFor } from '../access/permissions.ts'
import { principalOf, type Principal } from '../auth/session.ts'
import { AppError } from '../errors.ts'
import type { AuditSink } from '../ports.ts'
import { inputOf, validate } from '../validate.ts'

interface BrandRow {
  id: string
  name: string
  slug: string
  status: string
  shadowMode: boolean
  kind: string
  selfServe: boolean
}

// Row-level security shows only the brand that was set, so this can never return another brand's row; the
// id is named in the query as well, so that stays true even if the policy were ever wrong.
async function readBrand(pool: Pool, brandId: string): Promise<BrandRow | null> {
  return withBrand(pool, brandId, async (client) => {
    const result = await client.query(
      'select id, name, slug, status, shadow_mode, kind, self_serve from app.brand where id = $1',
      [brandId],
    )
    const row = result.rows[0]
    return row
      ? {
          id: row.id,
          name: row.name,
          slug: row.slug,
          status: row.status,
          shadowMode: row.shadow_mode,
          kind: row.kind,
          selfServe: row.self_serve,
        }
      : null
  })
}

export interface VisibleBrand {
  id: string
  name: string
  slug: string
  status: string
  role: string
  selfServe: boolean
}

// The brands a person can open. Someone who holds see_other_brands (the platform owner) sees every brand,
// each with the role platform_owner, read through a definer function that answers only for a platform owner.
// Everyone else sees exactly the brands they have a membership in, with that role.
export async function visibleBrands(pool: Pool, principal: Principal): Promise<VisibleBrand[]> {
  const seesAll =
    (principal.isPlatformOwner && grantFor('platform_owner', 'see_other_brands')) ||
    principal.memberships.some((m) => grantFor(m.role, 'see_other_brands'))
  if (seesAll) {
    const all = await pool.query(
      'select id, name, slug, status from app.brands_for_platform_owner($1) order by slug, id',
      [principal.userId],
    )
    const selfServe = await pool.query<{ id: string }>('select app.self_serve_brand_ids($1) as id', [
      principal.userId,
    ])
    const selfServeIds = new Set(selfServe.rows.map((row) => row.id))
    return all.rows.map((row) => ({
      id: row.id as string,
      name: row.name as string,
      slug: row.slug as string,
      status: row.status as string,
      role: 'platform_owner',
      selfServe: selfServeIds.has(row.id as string),
    }))
  }
  const brands: VisibleBrand[] = []
  for (const membership of principal.memberships) {
    const row = await readBrand(pool, membership.brandId)
    // A prospect is the owner's alone, whoever is a member of it.
    if (row && row.kind === 'customer')
      brands.push({
        id: row.id,
        name: row.name,
        slug: row.slug,
        status: row.status,
        role: membership.role,
        selfServe: row.selfServe,
      })
  }
  return brands
}

const addBrandBody = z.strictObject({
  name: z.string().trim().min(1).max(120),
  slug: z.string().regex(/^[a-z0-9-]{3,60}$/),
})

const brandParams = z.strictObject({ brandId: z.uuid() })
const handOverBody = z.strictObject({ email: z.string().trim().toLowerCase().email().max(254) })

export function registerBrandRoutes(table: RouteTable, deps: { pool: Pool; audit: AuditSink }): void {
  table.add({
    method: 'post',
    path: '/brands',
    access: { kind: 'platform_owner' },
    summary: 'Add a self-serve customer business (what checkout will do once a customer has paid)',
    handlers: [
      validate({ body: addBrandBody }),
      async (_req, res) => {
        const { body } = inputOf<{ body: z.infer<typeof addBrandBody> }>(res)
        const actor = principalOf(res).userId
        let id: string
        try {
          const made = await deps.pool.query<{ id: string }>('select app.create_brand($1, $2) as id', [
            body.name,
            body.slug,
          ])
          id = made.rows[0]!.id
        } catch (error) {
          if ((error as { code?: string }).code === '23505')
            throw new AppError(409, 'slug_taken', 'A business with that address name already exists.')
          throw error
        }
        await withBrand(deps.pool, id, async (client) => {
          await client.query('update app.brand set self_serve = true where id = $1', [id])
          await deps.audit.record(
            {
              action: 'brand.created',
              actor,
              brandId: id,
              subject: id,
              outcome: 'success',
              detail: { selfServe: true },
            },
            client,
          )
        })
        res.status(201).json({ id, name: body.name, slug: body.slug, selfServe: true })
      },
    ],
  })

  table.add({
    method: 'get',
    path: '/brands',
    access: { kind: 'enrolled' },
    summary:
      'The brands the signed-in person can open: their memberships, or every brand for the platform owner',
    handlers: [
      async (_req, res) => {
        res.json({ brands: await visibleBrands(deps.pool, principalOf(res)) })
      },
    ],
  })

  table.add({
    method: 'get',
    path: '/brands/:brandId',
    access: { kind: 'member' },
    summary: 'One brand, with the signed-in person’s role in it',
    handlers: [
      validate({ params: z.strictObject({ brandId: z.uuid() }) }),
      async (_req, res) => {
        const context = brandContextOf(res)
        const row = await readBrand(deps.pool, context.brandId)
        if (!row) throw new AppError(404, 'not_found', 'There is nothing at this address.')
        res.json({ ...row, role: context.actor })
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/close',
    access: { kind: 'permission', permission: 'onboard_brand' },
    summary: 'Close a business that is not active: it leaves the list, and its data is kept',
    handlers: [
      validate({ params: brandParams }),
      async (_req, res) => {
        const { params } = inputOf<{ params: z.infer<typeof brandParams> }>(res)
        const actor = principalOf(res).userId
        const made = await deps.pool.query<{ r: string }>('select app.close_brand($1) as r', [params.brandId])
        const result = made.rows[0]!.r
        if (result === 'not_found') throw new AppError(404, 'not_found', 'There is nothing at this address.')
        if (result === 'active')
          throw new AppError(
            409,
            'brand_active',
            'This business is active. Pause it first; only a business that is not active can be closed.',
          )
        if (result === 'already_closed')
          throw new AppError(409, 'already_closed', 'This business is already closed.')
        await withBrand(deps.pool, params.brandId, (client) =>
          deps.audit.record(
            {
              action: 'brand.closed',
              actor,
              brandId: params.brandId,
              subject: params.brandId,
              outcome: 'success',
              detail: {},
            },
            client,
          ),
        )
        res.json({ id: params.brandId, status: 'closed' })
      },
    ],
  })

  for (const [verb, state, action, summary] of [
    [
      'pause',
      'paused',
      'brand.paused',
      'Pause a business: planning and new work stop until it is made active again',
    ],
    ['activate', 'active', 'brand.activated', 'Make a business active'],
  ] as const) {
    table.add({
      method: 'post',
      path: `/brands/:brandId/${verb}`,
      access: { kind: 'permission', permission: 'onboard_brand' },
      summary,
      handlers: [
        validate({ params: brandParams }),
        async (_req, res) => {
          const { params } = inputOf<{ params: z.infer<typeof brandParams> }>(res)
          const actor = principalOf(res).userId
          const made = await deps.pool.query<{ r: string }>('select app.set_brand_running($1, $2) as r', [
            params.brandId,
            state,
          ])
          const result = made.rows[0]!.r
          if (result === 'not_found')
            throw new AppError(404, 'not_found', 'There is nothing at this address.')
          if (result === 'closed')
            throw new AppError(409, 'brand_closed', 'This business is closed. Open it again first.')
          if (result === 'unchanged')
            throw new AppError(
              409,
              'unchanged',
              `This business is already ${state === 'paused' ? 'paused' : 'active'}.`,
            )
          await withBrand(deps.pool, params.brandId, (client) =>
            deps.audit.record(
              {
                action,
                actor,
                brandId: params.brandId,
                subject: params.brandId,
                outcome: 'success',
                detail: {},
              },
              client,
            ),
          )
          res.json({ id: params.brandId, status: state })
        },
      ],
    })
  }

  table.add({
    method: 'post',
    path: '/brands/:brandId/reopen',
    access: { kind: 'permission', permission: 'onboard_brand' },
    summary: 'Open a closed business again, paused until the owner moves it on',
    handlers: [
      validate({ params: brandParams }),
      async (_req, res) => {
        const { params } = inputOf<{ params: z.infer<typeof brandParams> }>(res)
        const actor = principalOf(res).userId
        const made = await deps.pool.query<{ r: string }>('select app.reopen_brand($1) as r', [
          params.brandId,
        ])
        if (made.rows[0]!.r !== 'reopened')
          throw new AppError(409, 'not_closed', 'This business is not closed.')
        await withBrand(deps.pool, params.brandId, (client) =>
          deps.audit.record(
            {
              action: 'brand.reopened',
              actor,
              brandId: params.brandId,
              subject: params.brandId,
              outcome: 'success',
              detail: {},
            },
            client,
          ),
        )
        res.json({ id: params.brandId, status: 'paused' })
      },
    ],
  })

  table.add({
    method: 'post',
    path: '/brands/:brandId/hand-over',
    access: { kind: 'permission', permission: 'onboard_brand' },
    summary: 'Give a business to another person: they become its admin and everyone else loses access',
    handlers: [
      validate({ params: brandParams, body: handOverBody }),
      async (_req, res) => {
        const { params, body } = inputOf<{
          params: z.infer<typeof brandParams>
          body: z.infer<typeof handOverBody>
        }>(res)
        const actor = principalOf(res).userId
        const made = await deps.pool.query<{ new_user: string; removed: number }>(
          'select new_user, removed from app.hand_over_brand($1, $2, $3)',
          [params.brandId, body.email, actor],
        )
        const row = made.rows[0]
        if (!row)
          throw new AppError(
            404,
            'no_such_person',
            'There is no account with that email address, or no such business. The person must sign up first.',
          )
        await withBrand(deps.pool, params.brandId, (client) =>
          deps.audit.record(
            {
              action: 'brand.handed_over',
              actor,
              brandId: params.brandId,
              subject: params.brandId,
              outcome: 'success',
              detail: { to: row.new_user, peopleRemoved: row.removed },
            },
            client,
          ),
        )
        res.json({ id: params.brandId, newAdmin: row.new_user, peopleRemoved: row.removed })
      },
    ],
  })
}
