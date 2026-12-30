import { z } from 'zod'

// The shapes of the core's read replies, one schema per route, named after the reply. The core's contract
// test (apps/core/test/dashboard-contract.test.ts) parses its real replies with these, so a change on either
// side that breaks the other fails there. Objects are strict: a field the screen does not know is an error.
//
// Money is a string of millionths (bigint-safe); it is never a number.

const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/)
const micros = z.string().regex(/^\d+$/)

export const money = z.strictObject({ usdMicros: micros, inrMicros: micros })

// --- status ---------------------------------------------------------------------------------------------

export const statusReply = z.strictObject({
  killSwitch: z.strictObject({
    active: z.boolean(),
    scopes: z.array(
      z.strictObject({ scope: z.enum(['brand', 'channel', 'agent']), target: z.string().nullable() }),
    ),
  }),
  shadowMode: z.boolean(),
  canApprove: z.boolean(),
  canStop: z.boolean(),
  // How many posts wait for this person's yes (0 for someone who cannot approve): the count on Approvals.
  awaitingApproval: z.number().int().nonnegative().optional(),
})

// --- runs -----------------------------------------------------------------------------------------------

export const runState = z.enum([
  'created',
  'running',
  'succeeded',
  'failed',
  'needs_manual',
  'cancelled',
  'held',
])

export const runSummary = z.strictObject({
  id: z.uuid(),
  agent: z.string(),
  state: runState,
  startedByKind: z.enum(['user', 'agent', 'system', 'n8n']),
  startedAt: iso,
  finishedAt: iso.nullable(),
  cost: money,
})

// --- home -----------------------------------------------------------------------------------------------

export const homeReply = z.strictObject({
  results: z
    .strictObject({
      runsThisMonth: z.number().int().nonnegative(),
      costThisMonth: money,
      lastRuns: z.array(runSummary),
    })
    .nullable(),
  progress: z
    .strictObject({
      jobs: z.strictObject({
        waiting: z.number().int().nonnegative(),
        running: z.number().int().nonnegative(),
        held: z.number().int().nonnegative(),
        dead: z.number().int().nonnegative(),
        finished: z.number().int().nonnegative(),
      }),
    })
    .nullable(),
  waiting: z
    .strictObject({
      awaitingApproval: z.number().int().nonnegative(),
      oldestWaitingSince: iso.nullable(),
    })
    .nullable(),
  problems: z.strictObject({
    deadJobs: z.number().int().nonnegative(),
    openAlerts: z.number().int().nonnegative(),
    reviewCalls: z.number().int().nonnegative(),
  }),
  // Only a self-serve customer's Home has this part.
  customer: z
    .strictObject({
      limit: z
        .strictObject({ limitInr: z.number().int().nonnegative(), usedInrMicros: z.string() })
        .nullable(),
      notConnected: z.array(z.string()),
      waitingByChannel: z.array(z.strictObject({ channel: z.string(), posts: z.number().int() })),
      platforms: z.array(
        z.strictObject({
          key: z.string(),
          ads: z.strictObject({ capInr: z.number().int(), usedInrMicros: z.string() }).nullable(),
          posts: z.strictObject({
            writing: z.number().int(),
            waiting: z.number().int(),
            approved: z.number().int(),
          }),
        }),
      ),
      report: z
        .strictObject({
          state: z.enum(['making', 'ready', 'failed']),
          findings: z.number().int().nullable(),
          at: z.string(),
        })
        .nullable(),
      // Money decisions waiting for a yes (empty unless this person may approve budgets), and ideas the agents
      // wrote that nobody has opened yet.
      decisions: z
        .array(
          z.strictObject({
            kind: z.enum(['estimate', 'cap']),
            id: z.uuid(),
            title: z.string(),
            detail: z.string(),
            amountInrMicros: z.string(),
          }),
        )
        .default([]),
      newIdeas: z.number().int().nonnegative().default(0),
      // Paid, and the questionnaire not finished yet (false unless this person may answer it).
      questionnaireToFinish: z.boolean().default(false),
    })
    .nullable()
    .optional(),
})

// --- agents ---------------------------------------------------------------------------------------------

export const agentsReply = z.strictObject({
  items: z.array(
    z.strictObject({
      agent: z.string(),
      version: z.number().int().positive(),
      model: z.string(),
      effort: z.string(),
      state: z.enum(['running', 'blocked', 'idle']),
      costThisMonth: money,
    }),
  ),
})

// --- runs list and detail -------------------------------------------------------------------------------

export const runsReply = z.strictObject({
  items: z.array(runSummary),
  nextCursor: z.string().nullable(),
})

export const modelCall = z.strictObject({
  id: z.uuid(),
  runId: z.uuid(),
  jobId: z.uuid(),
  step: z.string(),
  model: z.string(),
  status: z.enum(['started', 'succeeded', 'failed', 'unknown']),
  possibleDuplicate: z.boolean(),
  inputTokens: z.number().int().nullable(),
  outputTokens: z.number().int().nullable(),
  cacheReadTokens: z.number().int().nullable(),
  cacheWriteTokens: z.number().int().nullable(),
  cost: money.nullable(),
  startedAt: iso,
  finishedAt: iso.nullable(),
})

export const auditEntry = z.strictObject({
  seq: z.number().int().positive(),
  at: iso,
  actorKind: z.enum(['user', 'agent', 'system', 'n8n']),
  actorId: z.uuid().nullable(),
  action: z.string(),
  outcome: z.enum(['success', 'failure']),
  subject: z.string().nullable(),
  detail: z.unknown(),
  hash: z.string(),
})

export const runDetailReply = z.strictObject({
  run: runSummary,
  jobs: z.array(
    z.strictObject({
      id: z.uuid(),
      jobClass: z.enum(['interactive', 'publishing', 'production', 'bulk']),
      state: z.enum(['waiting', 'running', 'held', 'dead', 'finished']),
      expectedResultType: z.string(),
      resultType: z.string().nullable(),
      createdAt: iso,
      finishedAt: iso.nullable(),
      attempts: z.array(
        z.strictObject({
          number: z.number().int().positive(),
          workerId: z.string(),
          state: z.enum(['active', 'succeeded', 'failed', 'superseded']),
          startedAt: iso,
          endedAt: iso.nullable(),
        }),
      ),
    }),
  ),
  modelCalls: z.array(modelCall),
  cost: money,
  audit: z.array(auditEntry),
  // True when the scan of the audit chain stopped at its cap before reaching the run's start.
  auditTruncated: z.boolean(),
})

// --- model-call review ----------------------------------------------------------------------------------

export const modelCallReviewReply = z.strictObject({
  // True when more calls need review than the list holds.
  truncated: z.boolean(),
  items: z.array(
    modelCall.extend({
      reason: z.enum(['unknown', 'possible_duplicate', 'no_cost']),
    }),
  ),
})

// --- audit ----------------------------------------------------------------------------------------------

export const auditReply = z.strictObject({
  items: z.array(auditEntry),
  nextBefore: z.number().int().positive().nullable(),
})

export const auditVerifyReply = z.strictObject({
  ok: z.boolean(),
  checkedAt: iso,
  findings: z.array(
    z.strictObject({
      kind: z.enum(['broken_chain', 'export_mismatch', 'log_shorter_than_export', 'chain_missing']),
      seq: z.number().int().positive().nullable(),
    }),
  ),
  lastExport: z.strictObject({ throughSeq: z.number().int().positive(), exportedAt: iso }).nullable(),
})

// --- session, brands, overdue approvals (Task 11) -------------------------------------------------------------

// A membership role as the core reports it. A platform owner has no membership role; `platformOwner` says so.
export const membershipRole = z.enum(['brand_admin', 'approver', 'sales_contact', 'viewer'])

// Where a customer reaches a person (core SUPPORT_EMAIL, SUPPORT_WHATSAPP); either may be unset.
export const supportContactReply = z.strictObject({
  email: z.string().nullable(),
  whatsapp: z.string().nullable(),
})

// Who runs the service (core SELLER_LEGAL_NAME, SELLER_ADDRESS, as on the tax invoices); unset: no name, no lines.
export const companyReply = z.strictObject({
  legalName: z.string().nullable(),
  addressLines: z.array(z.string()),
})

export const sessionReply = z.strictObject({
  user: z.strictObject({ id: z.string(), email: z.string(), name: z.string() }),
  twoFactorEnabled: z.boolean(),
  needsSecondFactor: z.boolean(),
  // True only on a staging deployment that has the second factor turned off: no code is asked for.
  secondFactorOff: z.boolean().optional(),
  // Present only when the deployment set a support contact.
  support: supportContactReply.optional(),
  enrolmentRequired: z.boolean(),
  platformOwner: z.boolean(),
  memberships: z.array(z.strictObject({ brandId: z.string(), role: membershipRole })),
  csrfToken: z.string().min(1),
})

export const brandSummary = z.strictObject({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  status: z.string(),
  role: z.string(),
  // A self-serve customer's business gets the customer menu and plain wording.
  selfServe: z.boolean(),
})

// POST /brands: a business added by the platform owner for a customer who buys from the storefront.
export const brandCreatedReply = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
  selfServe: z.boolean(),
})

export const brandsReply = z.strictObject({ brands: z.array(brandSummary) })

export const brandReply = z.strictObject({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  status: z.string(),
  shadowMode: z.boolean(),
  // A prospect is a business known only by its website; it has Search and Settings and nothing else.
  kind: z.enum(['customer', 'prospect']),
  selfServe: z.boolean(),
  role: z.string(),
})

export const overdueItem = z.strictObject({
  contentItemId: z.string(),
  versionId: z.string(),
  title: z.string().optional(),
  overdueSince: iso,
  requestedAt: iso,
})

export const overdueReply = z.strictObject({
  items: z.array(overdueItem),
  count: z.number().int().nonnegative(),
  popup: z.strictObject({ due: z.boolean() }),
})

export const overdueAckReply = z.strictObject({
  choice: z.enum(['review_now', 'later']),
  acknowledged: z.number().int().nonnegative(),
})

// --- sign-in and invites --------------------------------------------------------------------------------------

export const inviteLookupReply = z.strictObject({
  email: z.string(),
  role: membershipRole,
  brandName: z.string(),
})

export const inviteAcceptReply = z.strictObject({ userId: z.string() })

// --- content, approvals, approval settings, alerts (Task 12) --------------------------------------------------

export const versionState = z.enum([
  'draft',
  'in_checks',
  'check_failed',
  'awaiting_approval',
  'approved',
  'rejected',
  'superseded',
  'invalidated',
  'scheduled',
  'publish_unknown',
  'published',
  'withdrawn',
])

// GET /brands/:brandId/content: newest first; an item without a version has nulls in the version's fields.
export const contentListItem = z.strictObject({
  id: z.uuid(),
  kind: z.string(),
  currentVersionId: z.uuid().nullable(),
  number: z.number().int().positive().nullable(),
  state: versionState.nullable(),
  title: z.string().nullable(),
  overdue: z.boolean(),
  requestedAt: iso.nullable(),
  createdAt: iso.nullable(),
  afterComment: z.boolean().optional(),
})

export const contentListReply = z.strictObject({ items: z.array(contentListItem) })

// The stored payload is the content itself, not a reply envelope: the screen reads the fields it renders and
// keeps the rest untouched (an edit sends them back), so it is a loose object.
export const contentPayload = z.looseObject({
  kind: z.string().optional(),
  title: z.string().optional(),
  summary: z.string().optional(),
  body: z.array(z.looseObject({ type: z.string() })).optional(),
  hashtags: z.array(z.string()).optional(),
  // A social post's own fields.
  caption: z.string().optional(),
  call_to_action: z.string().optional(),
  assets: z.array(z.looseObject({ role: z.string().optional(), alt: z.string().optional() })).optional(),
})

export const checkResult = z.strictObject({
  name: z.string(),
  kind: z.enum(['blocking', 'score']),
  passed: z.boolean().nullable(),
  // The whole number from 1 to 5 of a score row; a blocking check has none.
  score: z.number().int().min(1).max(5).nullable().optional(),
  detail: z.unknown(),
  at: iso,
})

export const contentVersion = z.strictObject({
  id: z.uuid(),
  number: z.number().int().positive(),
  state: versionState,
  stateChangedAt: iso,
  hash: z.string(),
  hashScheme: z.string(),
  payload: contentPayload,
  // Where the version came from; a social post's carries its alternatives and picture (read with postProvenance).
  provenance: z.unknown().optional(),
  createdBy: z.strictObject({
    kind: z.enum(['user', 'agent', 'system', 'n8n']),
    userId: z.string().nullable(),
    runId: z.string().nullable(),
  }),
  createdAt: iso,
  checks: z.array(checkResult),
  // What the approver wrote when they asked for changes to this version, if they did.
  changeRequest: z.strictObject({ comment: z.string(), at: iso, by: z.string() }).nullable().optional(),
  // When and where the owner posted it by hand, while that stands; null (or absent) otherwise.
  manualPost: z
    .strictObject({ postedAt: iso, link: z.string().nullable(), recordedBy: z.string() })
    .nullable()
    .optional(),
})

export const contentItemReply = z.strictObject({
  id: z.uuid(),
  kind: z.string(),
  currentVersionId: z.uuid().nullable(),
  createdAt: iso,
  versions: z.array(contentVersion),
})

export const decisionReply = z.strictObject({ approvalId: z.string() })
// Ask for changes: the version is closed; runId is the rewrite it started (a strategy brief's), or null. When a brief's
// rewrite did not start, notStarted says why: 'revision_limit', or the code of the refusal (such as queue_busy).
export const changesRequestedReply = z.strictObject({
  approvalId: z.string(),
  runId: z.string().nullable(),
  notStarted: z.string().optional(),
})
export const commentReply = z.strictObject({ ok: z.literal(true) })
// M14: the Today read (GET content/today), one card per post waiting or needing a decision.
export const todayCard = z.strictObject({
  itemId: z.string().nullable(),
  versionId: z.string().nullable(),
  hash: z.string().nullable(),
  hashScheme: z.string().nullable(),
  kind: z.string(),
  title: z.string(),
  // Everything the approval covers, whole: the caption as written (line breaks kept), the hashtags, the call to action.
  caption: z.string(),
  hashtags: z.array(z.string()),
  callToAction: z.string().nullable(),
  channel: z.string().nullable(),
  day: z.string().nullable(),
  // The address of the post's picture (an image the platform serves with headers that keep it inert).
  picture: z.string().nullable().default(null),
  // A plain warning that does not stop approval ("No photo yet ..."); null when there is none.
  warning: z.string().nullable().default(null),
  // The picture is a finished picture of the owner's: its words are in it and the platform did not check them.
  finished: z.boolean().default(false),
  // The post has the owner's own video, not a picture.
  video: z.boolean().default(false),
  // The version was written after the owner's comment on the one before it.
  afterComment: z.boolean().optional(),
  check: z.strictObject({ passed: z.boolean(), reason: z.string().nullable() }),
  waitingSince: iso,
  overdue: z.boolean(),
  oneTap: z.boolean(),
})
// An approved post the owner has not posted yet (manual posting): the daily to-do.
export const readyCard = z.strictObject({
  itemId: z.string(),
  versionId: z.string(),
  hash: z.string(),
  hashScheme: z.string(),
  title: z.string(),
  channel: z.string().nullable(),
  day: z.string().nullable(),
  picture: z.string().nullable().default(null),
  // The post has the owner's own video instead of a picture.
  video: z.boolean().default(false),
  // The planned day has passed; said gently, never as an alert.
  late: z.boolean(),
  approvedAt: iso,
})
export const postedCard = z.strictObject({
  itemId: z.string(),
  title: z.string(),
  channel: z.string().nullable(),
  day: z.string().nullable(),
  postedAt: iso,
  link: z.string().nullable(),
})
export const todayReply = z.strictObject({
  cards: z.array(todayCard),
  ready: z.array(readyCard).default([]),
  readyMore: z.number().int().nonnegative().default(0),
  posted: z.array(postedCard).default([]),
  more: z.number().int().nonnegative(),
  bulk: z.strictObject({ allowed: z.boolean(), count: z.number().int().nonnegative() }),
  beingWritten: z.number().int().nonnegative(),
  plannedThisWeek: z.boolean(),
  autoPlan: z.boolean(),
  autoPlanNote: z.string().nullable(),
})
// POST content/approve-bulk: what was approved and what was skipped, with a plain reason for each.
export const bulkApproveReply = z.strictObject({
  approved: z.array(z.strictObject({ itemId: z.string(), approvalId: z.string() })),
  skipped: z.array(z.strictObject({ itemId: z.string(), code: z.string(), message: z.string() })),
})
// POST content/:itemId/post-edit and .../versions/:versionId/undo: the new version and why it did not pass.
// POST .../mark-posted and .../unmark-posted: where the post stands now.
export const postedReply = z.strictObject({
  versionId: z.string(),
  state: z.enum(['published', 'approved']),
  postedAt: iso.nullable(),
  link: z.string().nullable(),
})
export const postRevisionReply = z.strictObject({
  versionId: z.uuid(),
  number: z.number().int().positive(),
  state: z.enum(['awaiting_approval', 'check_failed']),
  failed: z.array(z.string()),
})

// The owner's own picture or video for a post: the new version, and which kind of file it was.
export const ownMediaReply = postRevisionReply.extend({ kind: z.enum(['picture', 'video']) })

export const versionCreatedReply = z.strictObject({
  versionId: z.uuid(),
  number: z.number().int().positive(),
  hash: z.string(),
})

// Whole minutes, as the core speaks them; the screen shows hours.
export const approvalSettingsReply = z.strictObject({
  firstReminderAfterMinutes: z.number().int().positive(),
  reminderGapMinutes: z.number().int().positive(),
  reminderCount: z.number().int().min(1).max(5),
  // The kinds that may be approved several at once; only these two can ever be listed.
  bulkKinds: z.array(z.enum(['social_post', 'article'])),
})

export const alert = z.strictObject({
  id: z.uuid(),
  severity: z.number().int(),
  kind: z.string(),
  detail: z.unknown(),
  raisedAt: iso,
  acknowledgedBy: z.string().nullable(),
  acknowledgedAt: iso.nullable(),
  resolvedAt: iso.nullable(),
  delivered: z.boolean(),
  deliveryAttempts: z.number().int().nonnegative(),
  deliveryStalled: z.boolean(),
  deliveryIssue: z.string().nullable(),
})

export const alertsReply = z.strictObject({ alerts: z.array(alert) })

// --- agent start, dead letters, users, kill switch (Task 13) ---------------------------------------------------

// A write the core answers with 204 and no body.
export const noContent = z.null()

// Closing, reopening and handing over a business: the id, and a little about what changed.
export const brandChangedReply = z.looseObject({ id: z.string() })

export const runStartedReply = z.strictObject({ runId: z.uuid(), jobId: z.uuid() })

// GET /brands/:brandId/jobs/dead: a bare list, newest death first.
export const deadJobsReply = z.array(
  z.strictObject({
    jobId: z.uuid(),
    runId: z.uuid(),
    jobClass: z.enum(['interactive', 'publishing', 'production', 'bulk']),
    deadAt: iso,
    attempts: z.number().int().nonnegative(),
  }),
)

export const member = z.strictObject({
  userId: z.uuid(),
  email: z.string(),
  name: z.string(),
  role: membershipRole,
  twoFactorEnabled: z.boolean(),
  since: iso,
})

export const usersReply = z.strictObject({
  members: z.array(member),
  pendingInvites: z.array(
    z.strictObject({
      id: z.uuid(),
      email: z.string(),
      role: membershipRole,
      expiresAt: iso,
      expired: z.boolean(),
    }),
  ),
})

export const inviteCreatedReply = z.strictObject({ id: z.uuid(), expiresAt: iso })
// `changed` is false when the person already had that role.
export const roleChangedReply = z.strictObject({
  userId: z.uuid(),
  role: membershipRole,
  changed: z.boolean(),
})

export const killScope = z.enum(['brand', 'channel', 'agent'])

export const killSwitch = z.strictObject({
  id: z.uuid(),
  scope: killScope,
  target: z.string().nullable(),
  active: z.boolean(),
  setBy: z.uuid(),
  setAt: iso,
})

export const killSwitchReply = z.strictObject({ switches: z.array(killSwitch), shadowMode: z.boolean() })
// `held`: how many waiting jobs the switch held; `created` is false when the same switch was already on.
export const switchSetReply = z.strictObject({
  switch: killSwitch,
  held: z.number().int().nonnegative(),
  created: z.boolean(),
})
export const switchReleasedReply = z.strictObject({
  released: z.boolean(),
  unheld: z.number().int().nonnegative(),
})
export const shadowModeReply = z.strictObject({ shadowMode: z.boolean() })

// GET /overdue: per brand the caller may approve in, what is overdue and whether the pop-up is due.
export const overdueAllReply = z.strictObject({
  brands: z.array(
    z.strictObject({
      brandId: z.string(),
      brandName: z.string(),
      count: z.number().int().positive(),
      popupDue: z.boolean(),
      firstRequestId: z.string(),
      firstItemId: z.string(),
      items: z.array(overdueItem),
    }),
  ),
})

// --- onboarding (M9) --------------------------------------------------------------------------------------
// A cost the core could not price yet is null, never zero. `why` text is not capped here: grading notes can push
// it past 300 characters.

const maybeMoney = z.strictObject({ usdMicros: micros.nullable(), inrMicros: micros.nullable() })
// The state of a job as the onboarding screens show it (spec 9): a job with an open question waits for the owner.
const agentJobState = z.enum(['waiting', 'running', 'waiting_for_answer', 'done', 'failed'])
const groupState = z.enum(['waiting', 'running', 'done', 'failed'])

export const intakeShape = z.strictObject({
  website: z.string(),
  socials: z.strictObject({
    instagram: z.string().optional(),
    facebook: z.string().optional(),
    linkedin: z.string().optional(),
    youtube: z.string().optional(),
  }),
  competitors: z.array(z.strictObject({ name: z.string(), website: z.string().optional() })),
})

export const researchSource = z.strictObject({
  id: z.string(),
  kind: z.string(),
  address: z.string().nullable(),
  documentName: z.string().nullable(),
  result: z.string(),
  flagged: z.boolean(),
})

export const researchGroup = z.strictObject({
  group: z.string(),
  state: groupState,
  searches: z.number().int().nonnegative(),
  fetches: z.number().int().nonnegative(),
  cost: maybeMoney,
  sources: z.array(researchSource),
})

export const onboardingReply = z.strictObject({
  step: z.string(),
  intake: intakeShape.nullable(),
  documents: z.number().int().nonnegative(),
  research: z
    .strictObject({
      runId: z.string(),
      state: z.string(),
      groups: z.array(researchGroup),
      merge: groupState,
      gaps: z.array(z.strictObject({ key: z.string(), why: z.string() })),
    })
    .nullable(),
  openSuggestions: z.number().int().nonnegative(),
  questionnaire: z
    .strictObject({
      state: agentJobState,
      total: z.number().int().nonnegative(),
      answered: z.number().int().nonnegative(),
      finished: z.boolean(),
    })
    .nullable(),
  factsRules: z
    .strictObject({
      state: agentJobState,
      openFacts: z.number().int().nonnegative(),
      openRules: z.number().int().nonnegative(),
      activeFacts: z.number().int().nonnegative(),
      activeRules: z.number().int().nonnegative(),
    })
    .nullable(),
  briefChoices: z
    .strictObject({
      state: agentJobState,
      total: z.number().int().nonnegative(),
      decided: z.number().int().nonnegative(),
    })
    .nullable(),
  // The strategy brief's latest version; null before the first brief. needsDecision: closed by a change request
  // at the revision limit, so no new version comes until the owner decides.
  brief: z
    .strictObject({
      itemId: z.string(),
      versionId: z.string(),
      number: z.number().int().positive(),
      state: versionState,
      revision: z.number().int().nonnegative(),
      needsDecision: z.boolean(),
    })
    .nullable(),
  // The latest strategist job, apart from any version; null before the first start. It shows a brief being written
  // (the first one too, while `brief` is still null) or waiting on a question.
  briefJob: z.strictObject({ state: agentJobState, questionId: z.string().optional() }).nullable(),
  // Gate 1: the latest brief version is approved.
  gate1: z.boolean(),
  cost: maybeMoney,
})

export const intakeSavedReply = z.strictObject({ intake: intakeShape })
export const researchStartedReply = z.strictObject({ runId: z.string(), jobIds: z.array(z.string()) })

export const questionnaireStartedReply = z.strictObject({ runId: z.string(), jobId: z.string() })
export const questionnaireQuestion = z.strictObject({
  id: z.string(),
  key: z.string(),
  position: z.number().int().positive(),
  text: z.string(),
  why: z.string(),
  options: z.array(z.string()),
  suggestedAnswer: z.string().nullable(),
  answer: z.string().nullable(),
})
export const questionnaireReply = z.strictObject({
  questionnaire: z
    .strictObject({
      id: z.string(),
      finishedAt: z.string().nullable(),
      questions: z.array(questionnaireQuestion),
    })
    .nullable(),
  job: z
    .strictObject({
      state: agentJobState,
      questionId: z.string().optional(),
    })
    .nullable(),
})
export const answerSavedReply = z.strictObject({ answered: z.boolean() })
export const questionnaireFinishedReply = z.strictObject({
  answered: z.number().int().nonnegative(),
  blank: z.number().int().nonnegative(),
})

export const documentSummary = z.strictObject({
  id: z.string(),
  fileName: z.string(),
  mediaType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  sha256: z.string(),
  parts: z.number().int().nonnegative(),
  uploadedAt: z.string().optional(),
})
export const documentsReply = z.strictObject({ documents: z.array(documentSummary) })
export const deletedReply = z.null()

// A source as the draft profile shows it: where it was read, when, and what it said. The core has already taken
// the stored flag marker off the extract, so `flagged` is the only place a flag shows.
export const suggestionSource = z.strictObject({
  id: z.string(),
  kind: z.string(),
  address: z.string().nullable(),
  // The uploaded file's name, for a document source.
  documentName: z.string().nullable(),
  readAt: z.string(),
  extract: z.string(),
  flagged: z.strictObject({ reason: z.string() }).nullable(),
})

export const suggestionItem = z.strictObject({
  id: z.string(),
  step: z.string(),
  key: z.string(),
  proposed: z.unknown(),
  why: z.string(),
  confidence: z.enum(['found', 'assumed', 'unknown']),
  options: z.unknown(),
  decision: z.enum(['accepted', 'edited', 'rejected']).nullable(),
  decidedValue: z.unknown(),
  decidedReason: z.string().nullable(),
  decidedAt: z.string().nullable(),
  createdAt: z.string(),
  sources: z.array(suggestionSource),
})
export const suggestionsReply = z.strictObject({ suggestions: z.array(suggestionItem) })
// Add as a case (a correction or an example): the id of the candidate case it made.
export const caseAddedReply = z.strictObject({ caseId: z.string() })
export const suggestionDecisionReply = z.strictObject({ createdId: z.string().nullable() })

// --- facts and rules (M10) ----------------------------------------------------------------------------------
// The suggestions are the shared shape above; a fact in force carries its sources, a rule its kind and why.

export const factsRulesStartedReply = z.strictObject({ runId: z.string(), jobId: z.string() })
export const activeFact = z.strictObject({
  id: z.string(),
  statement: z.string(),
  reviewDate: z.string(),
  sources: z.array(suggestionSource),
})
export const activeRule = z.strictObject({
  id: z.string(),
  kind: z.enum([
    'forbidden_topic',
    'forbidden_claim',
    'forbidden_word',
    'competitor_not_named',
    'tone_limit',
    'pause_dates',
  ]),
  text: z.string(),
  why: z.string(),
})
export const factsRulesReply = z.strictObject({
  job: z
    .strictObject({
      state: agentJobState,
      questionId: z.string().optional(),
    })
    .nullable(),
  facts: z.strictObject({ suggestions: z.array(suggestionItem), active: z.array(activeFact) }),
  rules: z.strictObject({ suggestions: z.array(suggestionItem), active: z.array(activeRule) }),
})

// --- brief choices (M11, spec 4, 6) ------------------------------------------------------------------------
export const briefChoicesStartedReply = z.strictObject({ runId: z.string(), jobId: z.string() })
export const briefChoice = z.strictObject({
  id: z.string(),
  key: z.string(),
  question: z.string(),
  why: z.string(),
  options: z.array(z.strictObject({ value: z.string(), tradeOff: z.string(), recommended: z.boolean() })),
  decision: z.enum(['accepted', 'edited']).nullable(),
  // The recommended value, another option or the owner's own words.
  picked: z.string().nullable(),
})
export const briefChoicesReply = z.strictObject({
  job: z.strictObject({ state: agentJobState, questionId: z.string().optional() }).nullable(),
  choices: z.array(briefChoice),
})
// --- the strategy brief (M11, spec 10) ---------------------------------------------------------------------
// The brief itself is a content item: the inbox's item reply shows it. revision: 0 for a brief started on its own.
export const briefStartedReply = z.strictObject({
  runId: z.string(),
  jobId: z.string(),
  revision: z.number().int().nonnegative(),
})
export const factAddedReply = z.strictObject({ factId: z.string(), suggestionId: z.string() })
export const ruleAddedReply = z.strictObject({ ruleId: z.string(), suggestionId: z.string() })
export const factChangedReply = z.strictObject({ factId: z.string() })
export const ruleChangedReply = z.strictObject({ ruleId: z.string() })

// --- agent questions (M10, spec 9) -------------------------------------------------------------------------
// A question an agent job asked the owner: open while `answer` is null.
export const agentQuestion = z.strictObject({
  id: z.string(),
  jobId: z.string(),
  runId: z.string(),
  agent: z.string(),
  question: z.string(),
  why: z.string(),
  options: z.array(z.string()),
  suggested: z.string().nullable(),
  createdAt: z.string(),
  answer: z.string().nullable(),
  answeredAt: z.string().nullable(),
})
export const agentQuestionsReply = z.strictObject({ questions: z.array(agentQuestion) })
export const agentQuestionAnsweredReply = z.strictObject({
  questionId: z.string(),
  requeued: z.literal(true),
})

// What the copywriter and creative director left with a social post's version. Read leniently: anything else
// (a strategy brief's provenance, an older post) simply shows no alternatives.
const postScores = z.looseObject({
  brandVoice: z.number(),
  clarity: z.number(),
  originality: z.number(),
  fitForPlatform: z.number(),
  callToAction: z.number(),
  visualQuality: z.number(),
})
export const postProvenance = z.looseObject({
  source: z.literal('copywriter'),
  alternatives: z
    .array(
      z.looseObject({
        variant: z.looseObject({
          caption: z.string(),
          hashtags: z.array(z.string()).optional(),
          callToAction: z.string().optional(),
          visual: z.looseObject({ headline: z.string().nullish(), subline: z.string().nullish() }).optional(),
        }),
        scores: postScores,
        unsupportedWording: z.boolean().optional(),
        unsafe: z.boolean().optional(),
        extraCallToAction: z.boolean().optional(),
        note: z.string().optional(),
        // The photo this version was drawn on, and its product; the picture itself is fetched by address.
        photoId: z.string().nullish(),
        photoSubject: z.string().nullish(),
        picture: z.boolean().optional(),
      }),
    )
    .default([]),
  scores: postScores.optional(),
  // `sources` (M14 on): where the fact comes from, in words; an older post has none.
  facts: z
    .array(z.looseObject({ id: z.string(), statement: z.string(), sources: z.array(z.string()).optional() }))
    .default([]),
  reason: z.string().optional(),
  // Whether this version has a picture to fetch (the core never sends its text).
  picture: z.boolean().optional(),
  // How the picture was made: its words, and whether the brand's own colours were used (M14 on).
  visual: z
    .looseObject({
      headline: z.string().nullish(),
      // The core stores null when a picture has no subline.
      subline: z.string().nullish(),
      colours: z.enum(['brand', 'default']).optional(),
      photo: z.boolean().optional(),
      // Which library photo the picture shows, how it was chosen, and the warning when none could be used.
      photoId: z.string().optional(),
      photoHow: z.enum(['model', 'subject', 'owner']).optional(),
      photoSubject: z.string().optional(),
      photoWarning: z.string().optional(),
      // The photo was made with AI for this post (marked so on the picture).
      aiPhoto: z.boolean().optional(),
      // A finished picture of the owner's (made elsewhere, its words in it), used exactly as it is.
      finished: z.boolean().optional(),
      finishedId: z.string().optional(),
      // The owner's own video (a file kept as it came, shown in a player and downloaded as it is).
      video: z.boolean().optional(),
      // The shape the picture was drawn in: portrait (4:5) or square; absent for a picture with no photo (square).
      aspect: z.enum(['square', 'portrait']).optional(),
      // The platform's own picture options in force (fixed lists), and, on a post that kept the owner's finished
      // picture after a comment about the picture, what the comment asked for.
      background: z.string().optional(),
      layout: z.string().optional(),
      finishedKept: z.boolean().optional(),
      asked: z
        .object({ background: z.string().nullable().optional(), layout: z.string().nullable().optional() })
        .optional(),
    })
    .optional(),
  // Set on a post the platform's picture maker built (kept by later edits, which also set `edited`).
  made: z.looseObject({ by: z.string().optional() }).optional(),
  // Set on a version the person edited, and on the one an undo made.
  edited: z.looseObject({ fromVersionId: z.string().optional(), at: z.string().optional() }).optional(),
  undoneFrom: z.string().optional(),
})

export const planState = z.enum([
  'planned',
  'in_production',
  'awaiting_approval',
  'approved',
  // The owner posted it by hand.
  'posted',
  'needs_decision',
  'stopped',
  // Its writer is held by a kill switch: not stopped by the person, so it cannot be written again.
  'held',
  'rejected',
])
export const planSlot = z.looseObject({
  id: z.string(),
  channel: z.string(),
  day: z.string(),
  theme: z.string(),
  topic: z.string(),
  state: planState,
  reason: z.string().nullable(),
  itemId: z.string().nullable(),
})
export const contentPlanReply = z.looseObject({
  autoPlan: z.boolean(),
  // Why the weekly tick last did not plan, in plain words (null when it did or has not run).
  autoPlanNote: z.string().nullable().default(null),
  plans: z.array(
    z.looseObject({
      id: z.string(),
      weekStart: z.string(),
      // Two posts of one day and topic that the plan made one, in plain words.
      planNote: z.string().nullable().default(null),
      // Every slot is stopped or has no live writer or post: the week may be planned again.
      canReplan: z.boolean().default(false),
      slots: z.array(planSlot),
    }),
  ),
})
// POST content/slots/:id/stop, /move and /restart: the slot and what became of it.
export const slotActionReply = z.looseObject({ slotId: z.string() })
// GET and PUT post-colours: three #rrggbb colours, or null for the standard ones.
export const postColoursReply = z.strictObject({
  colours: z.strictObject({ background: z.string(), text: z.string(), accent: z.string() }).nullable(),
})
export const planStartedReply = z.looseObject({
  planId: z.string(),
  slots: z.number().int(),
  alreadyPlanned: z.boolean(),
  // Slots of an existing plan that were written again; an older answer has none.
  restarted: z.number().int().default(0),
})
export const planAgainReply = z.looseObject({
  planId: z.string(),
  slots: z.number().int(),
  planNote: z.string().nullable().default(null),
})
export const autoPlanReply = z.looseObject({ autoPlan: z.boolean() })

// The photo library of a brand (GET /photos) and what one photo and one website search look like.
export const photoView = z.looseObject({
  id: z.string(),
  // A photo of a product, or a finished picture made elsewhere with its words in it (older replies are photos).
  kind: z.enum(['photo', 'finished']).default('photo'),
  status: z.enum(['candidate', 'active', 'retired']),
  title: z.string(),
  alt: z.string(),
  subject: z.string(),
  mime: z.string(),
  width: z.number(),
  height: z.number(),
  sizeBytes: z.number(),
  source: z.enum(['uploaded', 'imported']),
  sourceHost: z.string().nullable(),
  sourceUrl: z.string().nullable(),
})
export const photoImportView = z.looseObject({
  id: z.string(),
  url: z.string(),
  status: z.enum(['requested', 'working', 'done', 'failed']),
  message: z.string().nullable(),
  found: z.number(),
})
export const photosReply = z.looseObject({
  photos: z.array(photoView),
  import: photoImportView.nullable(),
  // Where this brand's product pictures are kept besides its own website (set by the platform owner).
  imageHost: z.string().nullish(),
  limits: z.looseObject({
    live: z.number(),
    finished: z.number().default(0),
    liveMax: z.number().default(40),
    candidates: z.number(),
    stored: z.number().default(0),
    storedMax: z.number().default(100),
  }),
})
export const photoReply = z.looseObject({ photo: photoView })
export const imageHostReply = z.looseObject({ imageHost: z.string().nullable() })
export const photoImportReply = z.looseObject({ import: photoImportView })
export const okReply = z.looseObject({ ok: z.literal(true) })

// --- the Content library -------------------------------------------------------------------------------

export const contentFileView = z.looseObject({
  // A picture is named by its photo id, a video by its hash.
  id: z.string(),
  kind: z.enum(['picture', 'video']),
  title: z.string(),
  mime: z.string(),
  sizeBytes: z.number(),
  width: z.number().nullable(),
  height: z.number().nullable(),
  usedIn: z.number().int().min(0),
  rightsConfirmed: z.boolean(),
  addedAt: iso,
})
export const contentFilesReply = z.looseObject({
  files: z.array(contentFileView),
  limits: z.looseObject({ pictureMaxBytes: z.number(), videoMaxBytes: z.number(), videosMax: z.number() }),
})
export const contentFileReply = z.looseObject({ file: contentFileView })
export const servicePauseReply = z.strictObject({
  state: z.enum(['working', 'paused']),
  changed: z.boolean(),
})

// --- website reports ------------------------------------------------------------------------------------

export const reportState = z.enum(['queued', 'running', 'ready', 'failed'])
export const reportStage = z.enum(['read', 'measure', 'ask', 'write'])

export const reportStartedReply = z.strictObject({ reportId: z.uuid() })
export const prospectCreatedReply = z.strictObject({ brandId: z.uuid() })

export const prospectsReply = z.strictObject({
  prospects: z.array(
    z.strictObject({
      brandId: z.uuid(),
      name: z.string(),
      siteUrl: z.string().nullable(),
      latestScore: z.number().int().nullable(),
      latestAt: iso.nullable(),
      state: z.enum(['open', 'closed']),
    }),
  ),
})

export const weekSummariesReply = z.strictObject({
  weeks: z.array(
    z.strictObject({
      weekStart: z.string(),
      planned: z.number().int(),
      posted: z.number().int(),
      approved: z.number().int(),
    }),
  ),
})

export const reportListReply = z.strictObject({
  reports: z.array(
    z.strictObject({
      id: z.uuid(),
      createdAt: iso,
      siteUrl: z.string(),
      state: reportState,
      score: z.number().int().nullable(),
      scoreChange: z.number().int().nullable(),
      partial: z.boolean(),
    }),
  ),
})

export const reportFinding = z.strictObject({
  id: z.string(),
  severity: z.enum(['high', 'medium', 'low']),
  title: z.string(),
  evidence: z.strictObject({
    urls: z.array(z.string()),
    value: z.union([z.string(), z.number()]).nullable(),
  }),
})

export const reportProbe = z.strictObject({
  question: z.string(),
  answer: z.string(),
  sources: z.array(z.string()),
  named: z.boolean(),
  namedSentence: z.string().nullable(),
  cited: z.boolean(),
  otherDomains: z.array(z.string()),
  competitorsNamed: z.array(z.string()),
  notMeasured: z.boolean(),
  // How many times the question was asked, and how many answers named and cited the business (absent: one answer).
  timesAsked: z.number().int().optional(),
  timesNamed: z.number().int().optional(),
  timesCited: z.number().int().optional(),
})

// A second AI engine's answers (Gemini), kept apart from Claude's. The core sends them to the platform owner only.
export const reportEngine = z.strictObject({
  engine: z.enum(['gemini']),
  model: z.string(),
  status: z.enum(['ok', 'not_set_up', 'unavailable', 'cost_limit']),
  note: z.string().nullable(),
  probes: z.array(reportProbe),
})

const reportComparedFinding = z.strictObject({
  id: z.string(),
  severity: z.enum(['high', 'medium', 'low']),
  title: z.string(),
})

// What changed since the ready report before this one, worked out by the server (never by a model).
export const reportComparison = z.strictObject({
  previousReportId: z.uuid(),
  previousAt: iso,
  scoreChange: z.number().int().nullable(),
  fixed: z.array(reportComparedFinding),
  newlyBroken: z.array(reportComparedFinding),
  stillOpen: z.array(reportComparedFinding),
  aiNamedChange: z.enum(['more', 'fewer', 'about_the_same', 'too_few']),
  aiNamedBefore: z.number().int(),
  aiNamedAfter: z.number().int(),
  citedBefore: z.number().int(),
  citedAfter: z.number().int(),
  askedBefore: z.number().int(),
  askedAfter: z.number().int(),
  sameQuestions: z.boolean(),
  competitorsSeen: z.array(z.string()),
  newCompetitors: z.array(z.string()),
  // The same move for each second engine, on its own answers. Platform owner only.
  engines: z
    .array(
      z.strictObject({
        engine: z.enum(['gemini']),
        aiNamedChange: z.enum(['more', 'fewer', 'about_the_same', 'too_few']),
        aiNamedBefore: z.number().int(),
        aiNamedAfter: z.number().int(),
        citedBefore: z.number().int(),
        citedAfter: z.number().int(),
        askedBefore: z.number().int(),
        askedAfter: z.number().int(),
      }),
    )
    .optional(),
})

export const reportReply = z.strictObject({
  id: z.uuid(),
  state: reportState,
  siteUrl: z.string(),
  businessName: z.string(),
  otherNames: z.array(z.string()),
  place: z.string().nullable(),
  competitors: z.array(z.string()),
  rerunOf: z.uuid().nullable(),
  progress: z.strictObject({ stage: reportStage, done: z.number().int(), of: z.number().int() }).nullable(),
  // Only what the screen reads; the page-by-page measurements stay on the server.
  measurements: z.looseObject({ measuredAt: iso, host: z.string(), pagesRead: z.number().int() }).nullable(),
  findings: z.array(reportFinding),
  questions: z.array(z.string()),
  probes: z.array(reportProbe),
  summary: z
    .strictObject({
      summary: z.string(),
      findings: z.array(z.strictObject({ id: z.string(), meaning: z.string(), action: z.string() })),
    })
    .nullable(),
  score: z.number().int().nullable(),
  scoreChange: z.number().int().nullable(),
  comparison: reportComparison.nullable(),
  source: z.enum(['owner', 'monthly']),
  partial: z.boolean(),
  partialReasons: z.array(z.string()),
  failure: z
    .strictObject({
      stage: reportStage,
      code: z.enum(['unreachable', 'blocked', 'not_html', 'not_english', 'internal']),
      message: z.string(),
    })
    .nullable(),
  createdAt: iso,
  finishedAt: iso.nullable(),
  // Present for the platform owner only.
  costUsdMicros: micros.optional(),
  // Present for the platform owner only: Gemini is not shown to customers yet.
  engines: z.array(reportEngine).optional(),
})

// The customer view: the businesses of one account, the services of one, and what its agents' work cost.

export const accountBusinessesReply = z.strictObject({
  items: z.array(
    z.strictObject({
      id: z.string(),
      name: z.string(),
      slug: z.string(),
      status: z.string(),
      role: z.string(),
      selfServe: z.boolean(),
      services: z.array(z.string()),
      stopped: z.boolean(),
      waitingForYou: z.number(),
      // Null when this person may not see money (an approver or a viewer).
      costThisMonth: money.nullable(),
      // The next day a paid month runs out, or the day the last one did; null when nothing was paid.
      paidUntil: z.string().nullable(),
      // What this month has used of the overall limit; null with nothing bought or for a person without money.
      limitUsed: z.strictObject({ usedInrMicros: z.string(), limitInr: z.number() }).nullable().default(null),
    }),
  ),
})

export const servicesReply = z.strictObject({
  items: z.array(
    z.strictObject({
      key: z.string(),
      name: z.string(),
      plain: z.string(),
      state: z.enum(['setting_up', 'working', 'paused', 'ended']),
      paused: z.boolean(),
      periodStart: z.string().nullable(),
      periodEnd: z.string().nullable(),
      monthlyFeeInrMicros: z.string().nullable(),
    }),
  ),
  // The questionnaire was finished: no service is waiting on the customer any more.
  questionnaireFinished: z.boolean().default(false),
  aiCreditInrMicros: z.string().nullable().default(null),
})

export const monthSummaryReply = z.strictObject({
  month: z.string(),
  posts: z.strictObject({ planned: z.number(), posted: z.number(), waiting: z.number() }),
  decisions: z.strictObject({ approved: z.number(), changesRequested: z.number(), rejected: z.number() }),
  website: z
    .strictObject({
      reportId: z.string(),
      checkedAt: z.string(),
      score: z.number().nullable(),
      scoreChange: z.number().nullable(),
      asked: z.number(),
      named: z.number(),
      toFix: z.array(z.string()),
      openCount: z.number(),
      competitors: z.array(z.strictObject({ name: z.string(), questions: z.number() })),
      questions: z.number(),
    })
    .nullable(),
  renewsOn: z.string().nullable(),
})

// What is left of the prepaid AI credit.
export const creditShape = z.strictObject({
  balanceInrMicros: z.string(),
  addedInrMicros: z.string(),
  expires: z.strictObject({ on: z.string(), amountInrMicros: z.string() }).nullable(),
  lowBelowInr: z.number().int(),
})
export const spendingReply = z.strictObject({
  credit: creditShape.nullable().default(null),
  month: z.string(),
  from: z.string(),
  to: z.string(),
  agentWork: z.strictObject({
    total: money,
    byAgent: z.array(z.strictObject({ agent: z.string(), cost: money })),
  }),
  fee: z.strictObject({
    monthlyInrMicros: z.string().nullable(),
    periodStart: z.string().nullable(),
    periodEnd: z.string().nullable(),
  }),
  limits: z
    .strictObject({
      ai: z
        .strictObject({ limitInr: z.number(), usedInrMicros: z.string(), expectedInrMicros: z.string() })
        .nullable(),
      ads: z.array(
        z.strictObject({
          platform: z.string(),
          limitInr: z.number(),
          usedInrMicros: z.string(),
          expectedInrMicros: z.string(),
        }),
      ),
      overall: z
        .strictObject({
          limitInr: z.number(),
          usedInrMicros: z.string(),
          expectedInrMicros: z.string(),
          chosen: z.boolean(),
        })
        .nullable(),
    })
    .nullable(),
  spent: z.array(
    z.strictObject({ kind: z.enum(['ai', 'ads']), source: z.string(), usedInrMicros: z.string() }),
  ),
  alerts: z.array(z.strictObject({ kind: z.string(), limit: z.string(), at: z.string() })),
  settings: z.strictObject({
    alertAt50: z.boolean(),
    alertAt80: z.boolean(),
    alertAt100: z.boolean(),
    alertEarly: z.boolean(),
    alertLowCredit: z.boolean(),
    alertWaiting: z.boolean(),
    onLimit: z.enum(['pause_and_ask', 'keep_posting']),
  }),
  resetsOn: z.string(),
})
export const spendSettingsReply = z.strictObject({ settings: spendingReply.shape.settings })
export const spendLimitsReply = z.strictObject({ ok: z.literal(true) })

export const inviteSignedInReply = z.strictObject({ brandId: z.string(), role: z.string() })

// --- shop and checkout ------------------------------------------------------------------------------------

export const orderSelection = z.strictObject({
  services: z.array(z.enum(['seo', 'geo', 'aeo'])),
  platforms: z.array(
    z.strictObject({
      key: z.enum(['meta', 'google', 'linkedin', 'x']),
      organic: z.boolean(),
      paid: z.boolean(),
      adCapInr: z.number().int().optional(),
    }),
  ),
  content: z.enum(['own', 'ai', 'both']),
  aiTools: z.array(z.enum(['canva', 'runway', 'higgsfield'])),
  goal: z.string().optional(),
  aiCapInr: z.number().int().optional(),
  askAboveInr: z.number().int().optional(),
})

const orderLine = z.strictObject({ serviceKey: z.string(), label: z.string(), amountInrMicros: z.string() })

// A state or union territory by its GST state code ("29", Karnataka): the place of supply on a tax invoice.
const gstState = z.strictObject({ code: z.string(), name: z.string() })

export const shopReply = z.strictObject({
  brandName: z.string(),
  siteUrl: z.string().nullable(),
  // The platforms already paid for, with what was chosen on each.
  running: z.array(
    z.strictObject({ key: z.string(), organic: z.boolean(), paid: z.boolean(), adCapInr: z.number().int() }),
  ),
  selfServe: z.boolean(),
  // False while paid ads are not on sale: the shop then offers posts only.
  paidAds: z.boolean(),
  gstPercent: z.number().int(),
  // The seller's state, from its GSTIN (null when unset): the customer's state the same means CGST and SGST.
  sellerStateCode: z.string().nullable(),
  states: z.array(gstState),
  payments: z.enum(['razorpay', 'stand_in', 'off']),
  services: z.array(
    z.strictObject({
      key: z.string(),
      name: z.string(),
      plain: z.string(),
      priceInrMicros: z.string().nullable(),
      bought: z.boolean(),
    }),
  ),
})

export const orderCreatedReply = z.strictObject({
  orderId: z.string(),
  provider: z.enum(['razorpay', 'stand_in']),
  providerOrderId: z.string(),
  keyId: z.string().nullable(),
  amountPaise: z.number().int(),
  lines: z.array(orderLine),
  subtotalInrMicros: z.string(),
  gstPercent: z.number().int(),
  gstInrMicros: z.string(),
  totalInrMicros: z.string(),
})

export const orderReply = z.strictObject({
  id: z.string(),
  state: z.enum(['created', 'paid']),
  lines: z.array(orderLine),
  subtotalInrMicros: z.string(),
  gstPercent: z.number().int(),
  gstInrMicros: z.string(),
  totalInrMicros: z.string(),
  selection: orderSelection,
  provider: z.enum(['razorpay', 'stand_in']),
  providerOrderId: z.string(),
  invoiceNo: z.string().nullable(),
  paidAt: z.string().nullable(),
  periodStart: z.string().nullable(),
  periodEnd: z.string().nullable(),
  method: z.string().nullable(),
  billing: z.strictObject({
    state: gstState.nullable(),
    gstin: z.string().nullable(),
    legalName: z.string().nullable(),
    address: z.string().nullable(),
    sez: z.boolean(),
  }),
  tax: z
    .strictObject({
      kind: z.enum(['cgst_sgst', 'igst']),
      cgstInrMicros: z.string(),
      sgstInrMicros: z.string(),
      igstInrMicros: z.string(),
    })
    .nullable(),
  // Null until paid. ready: the PDF can be downloaded; needs_state: the customer adds their state first (an order
  // paid before checkout asked); being_set_up: the seller's invoice details are not set yet.
  invoiceStatus: z.enum(['ready', 'needs_state', 'being_set_up']).nullable(),
})

export const invoicesReply = z.strictObject({
  items: z.array(
    z.strictObject({
      orderId: z.string(),
      invoiceNo: z.string(),
      paidAt: z.string(),
      totalInrMicros: z.string(),
      status: z.enum(['ready', 'needs_state', 'being_set_up']),
    }),
  ),
  states: z.array(gstState),
})

export const billingAddedReply = z.strictObject({ status: z.literal('added') })

export const orderStatusReply = z.strictObject({
  status: z.enum(['paid', 'already_paid', 'unknown_order', 'amount_mismatch']),
})

// The top up screen: the credit, what can be added and the invoice details last used.
export const creditReply = z.strictObject({
  monthLimit: z
    .strictObject({ limitInr: z.number().int(), leftInrMicros: z.string() })
    .nullable()
    .default(null),
  brandName: z.string(),
  credit: creditShape.nullable(),
  waiting: z.strictObject({ count: z.number().int(), inrMicros: z.string() }),
  amountsInr: z.array(z.number().int()),
  canTopUp: z.boolean(),
  payments: z.enum(['razorpay', 'stand_in', 'off']),
  gstPercent: z.number().int(),
  sellerStateCode: z.string().nullable(),
  states: z.array(z.strictObject({ code: z.string(), name: z.string() })),
  billing: z
    .strictObject({
      stateCode: z.string(),
      gstin: z.string().nullable(),
      legalName: z.string().nullable(),
      address: z.string().nullable(),
      sez: z.boolean(),
    })
    .nullable(),
})

// Self-serve sign-up: the business made for the new customer.
export const signUpReply = z.strictObject({ brandId: z.string() })

// The customer's own questionnaire (self-serve, after payment).
export const customerQuestion = z.strictObject({
  id: z.string(),
  key: z.string(),
  text: z.string(),
  why: z.string(),
  options: z.array(z.string()),
  long: z.boolean(),
  needed: z.boolean(),
  suggestedAnswer: z.string().nullable(),
  answer: z.string().nullable(),
})
export const customerQuestionnaireReply = z.strictObject({
  parts: z.array(
    z.strictObject({
      id: z.number(),
      // 'accounts' (part 6) is the choice of an account for each platform bought, not questions.
      kind: z.enum(['questions', 'accounts']),
      title: z.string(),
      blurb: z.string(),
      needed: z.boolean(),
      done: z.boolean(),
      answered: z.number(),
      questions: z.array(customerQuestion),
    }),
  ),
  answered: z.number(),
  total: z.number(),
  canStart: z.boolean(),
  finished: z.boolean(),
  savedAt: z.string().nullable(),
  siteUrl: z.string().nullable(),
  paid: z.strictObject({ totalInrMicros: z.string(), labels: z.array(z.string()) }).nullable(),
})
export const customerAnswerSaved = z.strictObject({ answered: z.boolean() })
export const customerQuestionnaireFinished = z.strictObject({ answered: z.number(), blank: z.number() })

// Connected accounts: the platforms bought and the account details given for each.
export const accountsReply = z.strictObject({
  platforms: z.array(
    z.strictObject({
      platform: z.enum(['meta', 'google', 'linkedin', 'x']),
      organic: z.boolean(),
      paid: z.boolean(),
      adCapInr: z.number().nullable(),
      link: z
        .strictObject({
          mode: z.enum(['gvcc', 'own']),
          handle: z.string().nullable(),
          url: z.string().nullable(),
          adAccount: z.string().nullable(),
          addedAt: z.string(),
        })
        .nullable(),
    }),
  ),
})
export const accountSavedReply = z.strictObject({ platform: z.string() })

// ---- Ideas and scripts (the trend agent) ----
export const ideaKind = z.enum(['ideas', 'video_script', 'picture_post', 'ad_words'])
const ideaItem = z.strictObject({
  id: z.uuid(),
  kind: ideaKind,
  request: z.string(),
  place: z.string().nullable(),
  seconds: z.number().int().nullable(),
  source: z.enum(['customer', 'weekly']),
  state: z.enum(['working', 'ready', 'failed']),
  saved: z.boolean(),
  failure: z.string().nullable(),
  createdAt: iso,
  finishedAt: iso.nullable(),
})
export const ideasReply = z.strictObject({
  available: z.boolean(),
  usage: z.strictObject({ used: z.number().int(), limit: z.number().int(), resetsOn: z.string() }),
  items: z.array(ideaItem),
})
const ideaFound = {
  found: z.array(z.string()),
  angle: z.string(),
  sources: z.array(z.strictObject({ url: z.string(), title: z.string() })),
  searches: z.number().int(),
}
export const ideaScene = z.strictObject({
  from: z.number().int(),
  to: z.number().int(),
  see: z.string(),
  say: z.strictObject({ mode: z.enum(['voice', 'text', 'none']), text: z.string() }),
})
export const ideaResult = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('ideas'),
    ...ideaFound,
    ideas: z.array(z.strictObject({ title: z.string(), why: z.string() })),
  }),
  z.strictObject({
    kind: z.literal('video_script'),
    ...ideaFound,
    title: z.string(),
    scenes: z.array(ideaScene),
    caption: z.string(),
    hashtags: z.array(z.string()),
  }),
  z.strictObject({
    kind: z.literal('picture_post'),
    ...ideaFound,
    title: z.string(),
    picture: z.string(),
    headline: z.string(),
    caption: z.string(),
    hashtags: z.array(z.string()),
  }),
  z.strictObject({
    kind: z.literal('ad_words'),
    ...ideaFound,
    headlines: z.array(z.string()),
    texts: z.array(z.string()),
  }),
])
export const makeOption = z.strictObject({
  method: z.enum(['ai_video', 'canva', 'photo', 'film']),
  priceInr: z.number().int().nullable(),
  title: z.string(),
  text: z.string(),
})
export const estimateRow = z.strictObject({
  id: z.uuid(),
  ideaId: z.uuid().nullable(),
  method: z.enum(['ai_video', 'canva', 'photo']),
  tool: z.enum(['runway', 'canva', 'higgsfield', 'platform']),
  title: z.string(),
  detail: z.string(),
  amountInrMicros: z.string(),
  state: z.enum(['waiting', 'approved', 'declined', 'made']),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
  // Once made: when, and the post it made (the version made, whatever is edited later).
  madeAt: z.string().nullable(),
  contentItemId: z.uuid().nullable(),
  contentVersionId: z.uuid().nullable(),
  // Why making it last failed, in plain words; null when it did not.
  makeError: z.string().nullable(),
})
export const ideaReply = ideaItem.extend({
  result: ideaResult.nullable(),
  make: z.array(makeOption),
  // postState: where the post it made stands now (a version state), null when not made or unknown.
  estimate: estimateRow.extend({ postState: z.string().nullable().default(null) }).nullable(),
})
export const estimatesReply = z.strictObject({
  credit: z
    .strictObject({ limitInr: z.number().int(), leftInrMicros: z.string(), balanceInrMicros: z.string() })
    .nullable(),
  items: z.array(estimateRow),
})
export const estimateMadeReply = z.strictObject({ estimateId: z.uuid() })
export const capSuggestion = z.strictObject({
  id: z.uuid(),
  fromPlatform: z.string(),
  toPlatform: z.string(),
  amountInr: z.number().int(),
  reason: z.string(),
  state: z.enum(['waiting', 'approved', 'declined']),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
})
export const capSuggestionsReply = z.strictObject({ items: z.array(capSuggestion) })
export type MakeOption = z.infer<typeof makeOption>
export type EstimateRow = z.infer<typeof estimateRow>
export type CapSuggestion = z.infer<typeof capSuggestion>
export const ideaStartedReply = z.strictObject({ ideaId: z.uuid() })
export const ideaSavedReply = z.strictObject({ saved: z.boolean() })
export type IdeaItem = z.infer<typeof ideaItem>
export type IdeaResult = z.infer<typeof ideaResult>

export const campaignDetailReply = z.strictObject({
  platform: z.string(),
  capInr: z.number().int(),
  spentInrMicros: z.string(),
  perDay: z.array(z.strictObject({ day: z.string(), inrMicros: z.string() })),
  monthEnds: z.string(),
})

// --- answers for AI search -----------------------------------------------------------------------------

export const answersReply = z.strictObject({
  available: z.boolean(),
  service: z.enum(['setting_up', 'working', 'paused', 'ended']).nullable(),
  batch: z
    .strictObject({
      id: z.uuid(),
      month: z.string(),
      state: z.enum(['working', 'ready', 'failed']),
      failure: z.string().nullable(),
      createdAt: iso,
      finishedAt: iso.nullable(),
      items: z.array(
        z.strictObject({
          itemId: z.uuid(),
          versionId: z.uuid().nullable(),
          shape: z.enum(['definition', 'facts_card', 'steps', 'comparison', 'faq']),
          title: z.string(),
          why: z.string().nullable(),
          state: z.string().nullable(),
        }),
      ),
      tasks: z.array(
        z.strictObject({
          kind: z.enum(['business_profile', 'reviews', 'directory', 'forum_answer', 'other']),
          title: z.string(),
          reason: z.string(),
        }),
      ),
      needs: z.array(z.strictObject({ question: z.string(), why: z.string() })),
      droppedCount: z.number().int(),
    })
    .nullable(),
})
export type AnswersReply = z.infer<typeof answersReply>
