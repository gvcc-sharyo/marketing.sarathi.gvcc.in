'use client'
import Link from 'next/link'
import { api } from '../api/client'
import { answersReply } from '../api/schemas'
import { useLoad } from '../api/use-load'
import {
  ANSWERS_FAILED,
  ANSWERS_INTRO,
  ANSWERS_NONE,
  ANSWERS_NOT_ON,
  ANSWERS_TITLE,
  ANSWERS_WORKING,
  NEEDS_LINK,
  NEEDS_NOTE,
  NEEDS_TITLE,
  SHAPE_WORD,
  TASKS_NOTE,
  TASKS_TITLE,
  TASK_WORD,
  droppedLine,
  itemStateWord,
  monthWord,
} from './aeo-words'

// "Answers we wrote for AI search": this month's items (each waits for approval like a post, and the customer puts it
// where they want it by hand), the things they can do to be named on other sites, and the facts we still need. A
// business that did not buy the service sees nothing; so does a screen whose answers could not be read, because the
// reports above it stand on their own.
export function AnswersForAiSearch({ brandId }: { brandId: string }) {
  const loaded = useLoad(() => api(answersReply, 'GET', `/brands/${brandId}/answers`), brandId)
  if (loaded.state !== 'ready') return null
  const { available, service, batch } = loaded.data
  if (service === null && batch === null) return null

  return (
    <section className="panel" aria-labelledby="h-answers">
      <div className="pad stack-l">
        <div>
          <h2 id="h-answers" className="subhead">
            {ANSWERS_TITLE}
          </h2>
          <p className="muted">{ANSWERS_INTRO}</p>
        </div>
        {batch === null ? (
          <p>{available ? ANSWERS_NONE : ANSWERS_NOT_ON}</p>
        ) : (
          <>
            <p className="muted small">{monthWord(batch.month)}</p>
            {batch.state === 'working' ? <p>{ANSWERS_WORKING}</p> : null}
            {batch.state === 'failed' ? <p>{ANSWERS_FAILED}</p> : null}
            {batch.items.length > 0 ? (
              <ul className="list">
                {batch.items.map((item) => {
                  const state = itemStateWord(item.state)
                  return (
                    <li key={item.itemId} className="wrap-row">
                      <div className="grow">
                        <b>
                          <Link href={`/b/${brandId}/inbox/${item.itemId}`}>{item.title}</Link>
                        </b>
                        <div className="muted small">{SHAPE_WORD[item.shape]}</div>
                        {item.why ? <div className="small">{item.why}</div> : null}
                      </div>
                      <span className={`tag ${state.kind}`}>{state.label}</span>
                    </li>
                  )
                })}
              </ul>
            ) : null}
            {droppedLine(batch.droppedCount) ? (
              <p className="muted small">{droppedLine(batch.droppedCount)}</p>
            ) : null}
            {batch.tasks.length > 0 ? (
              <div>
                <h3>{TASKS_TITLE}</h3>
                <p className="muted small">{TASKS_NOTE}</p>
                <ul className="list">
                  {batch.tasks.map((task, i) => (
                    <li key={`${i}-${task.title}`}>
                      <b>{task.title}</b>
                      <div className="muted small">{TASK_WORD[task.kind]}</div>
                      <div className="small">{task.reason}</div>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {batch.needs.length > 0 ? (
              <div>
                <h3>{NEEDS_TITLE}</h3>
                <p className="muted small">{NEEDS_NOTE}</p>
                <ul className="list">
                  {batch.needs.map((need, i) => (
                    <li key={`${i}-${need.question}`}>
                      <b>{need.question}</b>
                      <div className="small">{need.why}</div>
                    </li>
                  ))}
                </ul>
                <Link className="btn sm" href={`/b/${brandId}/order/questionnaire`}>
                  {NEEDS_LINK}
                </Link>
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  )
}
