import { words } from './format'

// The audit actions the core writes, in the screen's words. The audit filter offers exactly these (the core
// matches an action exactly); an action not listed here still shows, as its code in words.
export const ACTIONS: Record<string, string> = {
  'agent.run_started': 'Run started',
  'approval.approved': 'Approved an item',
  'approval.rejected': 'Rejected an item',
  'approval.commented': 'Commented on an item',
  'approval.changes_requested': 'Asked for changes on an item',
  'approval.overdue': 'An approval became overdue',
  'approval.escalated': 'Sent an overdue approval to someone else',
  'approval.invalidated': 'Withdrew an approval because a fact changed',
  'onboarding.brief_choices_started': 'Started finding the open strategic choices',
  'content.week_planned': 'Planned a week of posts',
  'content.week_replanned': 'Planned a week again after every post of it was stopped',
  'content.week_restarted': 'Wrote the stuck posts of a week again',
  'content.post_revision_not_started': 'Could not start writing a post again',
  'approval.bulk_run': 'Approved several posts at once',
  'approval.undone': 'Took back an approval',
  'content.marked_posted': 'Marked a post as posted',
  'content.unmarked_posted': 'Took a post back to ready',
  'content.post_edited': 'Edited a post',
  'content.slot_stopped': 'Stopped a planned post',
  'content.slot_moved': 'Moved a planned post to another day',
  'content.slot_restarted': 'Wrote a stopped post again',
  'brand.post_colours_set': 'Changed the colours of post pictures',
  'content.post_photo_replaced': 'Replaced the photo of a post',
  'content.post_finished_picture_used': 'Used a finished picture for a post',
  'content.post_own_video_used': 'Used their own video for a post',
  'content.post_platform_picture_used':
    "Made a post with the platform's own picture instead of a finished one",
  'content.post_version_reused': 'Used an older version of a post again',
  'account.linked': 'Gave the details of a social or ad account',
  'account.removed': 'Removed the details of an account',
  'brand.paused': 'Paused a business',
  'brand.activated': 'Made a business active',
  'brand.closed': 'Closed a business',
  'brand.reopened': 'Opened a closed business again',
  'brand.handed_over': 'Handed a business to another person',
  'ad_cap.set': 'Changed the monthly cap on ad spending',
  'spend_limit.set': 'Changed a spending limit',
  'spend_settings.changed': 'Changed the spending alerts or what happens at a limit',
  'auth.signed_up': 'Signed up and made their business',
  'order.created': 'Started an order and went to pay',
  'order.paid': 'Payment received for an order',
  'order.amount_mismatch': 'A payment did not match its order and was held for checking',
  'order.billing_added': 'Added the state for an older invoice',
  'content_file.added': 'Added a picture or video to Content',
  'content_file.removed': 'Took a video out of Content',
  'photo.added': 'Added a photo to the library',
  'photo.edited': 'Changed the words of a photo',
  'photo.retired': 'Took a photo out of use',
  'photo.deleted': 'Deleted a photo that was out of use',
  'photo.candidate_discarded': 'Did not keep a photo found on the website',
  'photo.import_requested': 'Asked to find photos on the website',
  'photo.import_claimed': 'Started looking for photos on the website',
  'photo.import_finished': 'Finished looking for photos on the website',
  'photo.candidate_added': 'Found a photo on the website for the owner to check',
  'brand.image_host_set': 'Changed where the product pictures are stored',
  'content.auto_plan_set': 'Changed whether weeks are planned by itself',
  'content.auto_plan_note_set': 'Updated the note about the weekly plan',
  'onboarding.brief_started': 'Started writing the strategy brief',
  'onboarding.brief_revision_not_started': 'Could not start the next brief revision',
  'onboarding.gate_passed': 'Passed gate 1: the strategy brief is approved',
  'evaluation.case_added': 'Added an evaluation case',
  'auth.invite_lookup': 'Looked up an invite',
  'auth.locked_out': 'Locked a sign-in after too many tries',
  'platform.bootstrapped': 'Set up the platform owner',
  'trigger.received': 'Received a trigger',
  'worker.attempt_ended': 'A worker attempt ended',
  'worker.attempt_refused': 'Refused a worker attempt',
  'onboarding.intake_saved': 'Saved the onboarding intake',
  'onboarding.document_uploaded': 'Uploaded an onboarding document',
  'onboarding.document_deleted': 'Deleted an onboarding document',
  'onboarding.research_started': 'Started the research',
  'onboarding.suggestions_added': 'Added suggestions to the draft profile',
  'onboarding.suggestion_decided': 'Decided on a suggestion',
  'onboarding.questionnaire_started': 'Started the questionnaire',
  'onboarding.questionnaire_finished': 'Finished the questionnaire',
  'onboarding.facts_rules_started': 'Started finding facts and rules',
  'onboarding.fact_changed': 'Changed a fact',
  'onboarding.rule_changed': 'Changed a rule',
  'onboarding.agent_question_raised': 'An agent asked a question',
  'onboarding.agent_question_answered': 'Answered an agent question',
  'approval.popup_acknowledged': 'Answered the overdue pop-up',
  'approval.no_recipient': 'Found no one to ask for approval',
  'approval_settings.updated': 'Changed the approval settings',
  'content.version_created': 'Made a new version of an item',
  'content.state_changed': 'Moved an item to a new state',
  'alerts.acknowledged': 'Acknowledged an alert',
  'killswitch.set': 'Set a kill switch',
  'killswitch.released': 'Released a kill switch',
  'brand.shadow_mode_changed': 'Changed shadow mode',
  'idea.asked': 'Asked for ideas or a script',
  'idea.saved': 'Saved an idea or script',
  'estimate.asked': 'Asked for the price of making something',
  'estimate.approved': 'Approved the price of making something',
  'estimate.declined': 'Said not now to the price of making something',
  'estimate.made': 'Made a picture post at the approved price',
  'estimate.make_failed': 'Could not make a picture post at the approved price; nothing was charged',
  'cap_suggestion.made': 'Suggested moving ad cap between platforms',
  'cap_suggestion.approved': 'Approved moving ad cap between platforms',
  'cap_suggestion.declined': 'Said not now to moving ad cap',
  'idea.unsaved': 'Took an idea or script off the saved list',
  'aeo.started': 'Started this month’s answers for AI search',
  'aeo.ready': 'Finished this month’s answers for AI search',
  'aeo.failed': 'Could not write this month’s answers for AI search',
  'report.started': 'Started a website report',
  'report.rerun_started': 'Ran a website report again',
  'brand.created': 'Added a customer business',
  'brand.services_set': 'Set the services of a business',
  'prospect.created': 'Added a prospect',
  'prospect.closed': 'Closed a prospect',
  'prospect.reopened': 'Opened a closed prospect again',
  'jobs.dead': 'Moved a job to dead letters',
  'jobs.requeued': 'Requeued a dead job',
  'jobs.cancelled': 'Cancelled a dead job',
  'jobs.held_result_discarded': 'Discarded a held result',
  'users.invited': 'Invited a user',
  'users.invite_withdrawn': 'Withdrew an invite',
  'users.role_changed': 'Changed a role',
  'users.removed': 'Removed a user',
  'users.second_factor_reset': 'Reset a second factor',
  'auth.invite_accepted': 'Accepted an invite',
  'audit.read': 'Read the audit log',
  'audit.verified': 'Checked the audit chain',
}

export function actionLabel(action: string): string {
  return ACTIONS[action] ?? words(action.replace(/\./g, ' '))
}

const ACTOR_KINDS: Record<string, string> = {
  agent: 'An agent',
  system: 'The platform',
  n8n: 'The workflow runner (n8n)',
}

// Who did it: a person by name when the screen knows them, "You" for the reader.
export function actorLabel(
  entry: { actorKind: string; actorId: string | null },
  me: string,
  names: Map<string, string>,
): string {
  if (entry.actorKind !== 'user') return ACTOR_KINDS[entry.actorKind] ?? words(entry.actorKind)
  if (entry.actorId === null) return 'Someone not signed in'
  if (entry.actorId === me) return 'You'
  return names.get(entry.actorId) ?? 'Someone outside this brand'
}

const ID = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32,})$/i

// "rerunOf" and "rerun_of" both read "Rerun of".
const label = (key: string): string => words(key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase())

const shown = (value: unknown): string => {
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  if (Array.isArray(value) && value.every((v) => typeof v !== 'object')) return value.join(', ')
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

const short = (text: string): string => (text.length > 200 ? `${text.slice(0, 199)}…` : text)

// What an entry's details say, in words; ids and fingerprints apart, so they can stay folded away.
export function detailParts(detail: unknown): { text: string; ids: string } {
  if (detail === null || detail === undefined) return { text: '', ids: '' }
  if (typeof detail !== 'object') return { text: String(detail), ids: '' }
  const record = detail as Record<string, unknown>
  if ('from' in record && 'to' in record)
    return { text: `${String(record['from'])} → ${String(record['to'])}`, ids: '' }
  const text: string[] = []
  const ids: string[] = []
  for (const [key, value] of Object.entries(record)) {
    if (value === null || value === undefined || value === '') continue
    if (Array.isArray(value) && value.length === 0) continue
    const one = `${label(key)}: ${shown(value)}`
    if (/(Id|Ids|_id|_ids)$/.test(key) || (typeof value === 'string' && ID.test(value))) ids.push(one)
    else text.push(one)
  }
  return { text: short(text.join(', ')), ids: ids.join(', ') }
}
