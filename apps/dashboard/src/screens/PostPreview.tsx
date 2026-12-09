// A social post as it will look on a phone. The picture is an SVG the platform made from the brand's own words
// and colours. It is shown only as an image (its markup is never put into the page), so nothing inside it can run.

export interface PostFields {
  caption?: string
  hashtags?: string[]
  call_to_action?: string
  title?: string
}

// An svg as an image address: every character that could end the address or the attribute is percent-encoded.
export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}

export function PostPreview(props: {
  post: PostFields
  svg: string | null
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
  photo?: { subject: string | null } | null
  photoWarning?: string | null
}) {
  const { post, svg } = props
  const tags = post.hashtags ?? []
  return (
    <figure className="phone" aria-label="Preview of the post">
      {props.badge ? <span className="tag ok phone-badge">{props.badge}</span> : null}
      <div className="phone-bar" aria-hidden="true">
        <span className="phone-dot" />
        <b>{props.brandName ?? 'Preview'}</b>
      </div>
      {svg ? (
        <img
          className="phone-pic"
          src={svgDataUrl(svg)}
          alt={props.alt ?? post.title ?? 'The post picture'}
        />
      ) : (
        <div className="phone-pic phone-nopic muted small">No picture was made for this version.</div>
      )}
      <figcaption className="phone-text">
        {props.writtenBy ? <span className="tag plain phone-by">{props.writtenBy}</span> : null}
        <p className="phone-caption">{post.caption}</p>
        {tags.length > 0 ? <p className="phone-tags">{tags.join(' ')}</p> : null}
        {post.call_to_action ? <p className="phone-cta">{post.call_to_action}</p> : null}
      </figcaption>
      {svg && props.photo ? (
        <p className="phone-origin muted tiny" data-picture="photo">
          {props.photo.subject
            ? `Your own photo: ${props.photo.subject}. The words are added by code: no AI image`
            : 'Your own photo. The words are added by code: no AI image'}
        </p>
      ) : svg ? (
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
