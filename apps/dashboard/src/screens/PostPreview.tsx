'use client'
import { Caption } from './Caption'
import { ownVideoOrigin } from './posting-words'

// A social post as it will look on a phone. The picture is made by the platform from the brand's own words and
// photo and shown only as an image fetched by address (its markup is never put into the page).

export interface PostFields {
  caption?: string
  hashtags?: string[]
  call_to_action?: string
  title?: string
}

export function PostPreview(props: {
  post: PostFields
  // The address of the picture (served by the platform as an inert image); null when there is none.
  src: string | null
  // The brand's name when known; the label then names it, otherwise it says "the brand".
  brandName?: string
  alt?: string
  // Marks the post the agents chose, when it is shown beside others.
  badge?: string
  // Who wrote the words, in plain words ("Written by an AI writer", "Edited by you"); nothing when left out.
  writtenBy?: string
  // Whether the picture used the brand's own colours; a post made before the colour setting used the standard ones.
  colours?: 'brand' | 'default'
  // The picture is the brand's own photo (the product it shows), and the warning when no photo could be used.
  // ai: the photo was made with AI for this post, and is not the brand's own.
  photo?: { subject: string | null; ai?: boolean } | null
  photoWarning?: string | null
  // The picture is a finished picture of the owner's: its words are in it and the platform did not check them.
  finished?: boolean
  // The address of the owner's own video; when set it is played in place of a picture.
  video?: string | null
}) {
  const { post, src } = props
  const tags = post.hashtags ?? []
  return (
    <figure className="phone" aria-label="Preview of the post">
      {props.badge ? <span className="tag ok phone-badge">{props.badge}</span> : null}
      <div className="phone-bar" aria-hidden="true">
        <span className="phone-dot" />
        <b>{props.brandName ?? 'Preview'}</b>
      </div>
      {props.video ? (
        <video
          className="phone-pic"
          controls
          playsInline
          preload="metadata"
          src={props.video}
          aria-label={props.alt ?? post.title ?? 'The post video'}
        />
      ) : src ? (
        <img className="phone-pic" src={src} alt={props.alt ?? post.title ?? 'The post picture'} />
      ) : (
        <div className="phone-pic phone-nopic muted small">No picture was made for this version.</div>
      )}
      <figcaption className="phone-text">
        {props.writtenBy ? <span className="tag plain phone-by">{props.writtenBy}</span> : null}
        {post.caption ? <Caption className="phone-caption" text={post.caption} /> : null}
        {tags.length > 0 ? <p className="phone-tags">{tags.join(' ')}</p> : null}
        {post.call_to_action ? <p className="phone-cta">{post.call_to_action}</p> : null}
      </figcaption>
      {props.video ? (
        <>
          <p className="phone-origin muted tiny" data-picture="video">
            {ownVideoOrigin}
          </p>
          <p className="callout warn small phone-warning" data-picture="check-words" role="note">
            Check the video yourself.
          </p>
        </>
      ) : src && props.finished ? (
        <>
          <p className="phone-origin muted tiny" data-picture="finished">
            Your own finished picture. The words in the picture were put there by you; the platform did not
            check them.
          </p>
          <p className="callout warn small phone-warning" data-picture="check-words" role="note">
            Check the words in the picture yourself.
          </p>
        </>
      ) : src && props.photo ? (
        <p className="phone-origin muted tiny" data-picture="photo">
          {props.photo.ai
            ? 'A photo made with AI, marked AI-generated. The words are added by code.'
            : props.photo.subject
              ? `Your own photo: ${props.photo.subject}. The words are added by code: no AI image`
              : 'Your own photo. The words are added by code: no AI image'}
        </p>
      ) : src ? (
        <p className="phone-origin muted tiny">
          {props.colours === 'brand'
            ? "Picture made by code in the brand's colours: no AI image"
            : 'Picture made by code in the standard colours: no AI image'}
        </p>
      ) : null}
      {props.photoWarning ? (
        <p className="callout warn small phone-warning" data-picture="no-photo">
          {props.photoWarning}
        </p>
      ) : null}
    </figure>
  )
}
