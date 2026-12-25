// MainPanel.tsx — the item view's stage: what the saved thing is, drawn as
// itself. A brand-specific card (GitHub repo, Reddit post), a media reel, the
// article, or what was saved as itself (OwnPanel). Expanded.tsx holds the
// overlay and the sidebar around it.
import type { ReactElement, ReactNode } from 'react'
import { Icon } from '../components/icons'
import { Carousel } from '../components/Carousel'
import { ArticlePanel } from './ArticlePanel'
import { OwnPanel } from './OwnPanel'
import { imgGradient } from '../util/format'
import { isMediaFirst, sourceGlyph, githubParts } from '../domain/source'
import type { Citation, UIItem } from '../types'
import { Button } from '../ui/Button'

function openUrl(url?: string | null) {
  if (url) window.open(url, '_blank')
}

function GithubPanel({ item }: { item: UIItem }): ReactElement {
  const { owner, repo } = githubParts(item.url)
  return (
    <div className="exp-card">
      <div className="exp-card-logo">
        <Icon name="github" size={44} />
      </div>
      <Field label="Project name" value={repo || item.title || ''} big />
      {item.note && <Field label="Description" value={item.note} />}
      {(owner || item.siteName) && <Field label="Owner" value={owner || item.siteName || ''} />}
      <Button asChild size="lg">
        <a href={item.url ?? undefined} target="_blank" rel="noopener noreferrer">
          <Icon name="open-github" /> View on GitHub
        </a>
      </Button>
    </div>
  )
}

function RedditPanel({ item }: { item: UIItem }): ReactElement {
  return (
    <div className="exp-card reddit">
      <div className="exp-reddit-head">
        <Icon name="reddit" size={56} />
      </div>
      <div className="exp-reddit-body">
        <div className="exp-reddit-tag">reddit</div>
        <div className="exp-reddit-text">{item.title || item.note}</div>
        {item.url && (
          <Button asChild size="lg">
            <a href={item.url} target="_blank" rel="noopener noreferrer">
              <Icon name="open-reddit" /> View on Reddit
            </a>
          </Button>
        )}
      </div>
    </div>
  )
}

function MediaPanel({ item, slidesLoading }: { item: UIItem; slidesLoading?: boolean }): ReactElement {
  const brand = sourceGlyph(item)
  const media = item.thumb
  // A multi-photo post is a deck to swipe through, not one cropped still. The
  // play glyph is deliberately dropped here: every slide is a photo, so the
  // only thing left to signal is which slide you're on, which the dots do.
  if (item.slides && item.slides.length > 1) {
    return (
      <Carousel
        slides={item.slides}
        alt={item.title || ''}
        onOpen={() => openUrl(item.url)}
        badge={
          brand ? (
            <span className="exp-media-badge">
              <Icon name={brand} size={15} />
            </span>
          ) : null
        }
      />
    )
  }
  return (
    <div className="exp-media" onClick={() => openUrl(item.url)}>
      <div
        className="exp-media-frame"
        style={media ? undefined : { background: imgGradient((item.title || 'v').length * 7) }}
      >
        {media && <img className={slidesLoading ? 'loading' : ''} src={media} alt={item.title || ''} loading="lazy" />}
        {item.type === 'video' && (
          <div className="exp-play">
            <Icon name="play" size={30} />
          </div>
        )}
        {brand && (
          <span className="exp-media-badge">
            <Icon name={brand} size={15} />
          </span>
        )}
        {slidesLoading && <SlidesLoading />}
      </div>
    </div>
  )
}

// Shown over the single thumbnail while the server is still pulling an
// Instagram post's remaining slides (see the API.slides effect in App.tsx).
// A sidecar with a dozen photos can take several seconds to come back, and
// until it does the view is indistinguishable from a one-image post — so the
// deck being on its way is the one thing worth saying.
function SlidesLoading(): ReactElement {
  return (
    <div className="exp-slides-loading" role="status">
      <span className="exp-slides-dots">
        <span />
        <span />
        <span />
      </span>
      Loading carousel
    </div>
  )
}

function Field({ label, value, big }: { label: string; value: string; big?: boolean }): ReactElement {
  return (
    <div className="exp-field">
      <div className="exp-field-label eyebrow">{label}</div>
      <div className={`exp-field-val${big ? ' big' : ''}`}>{value}</div>
    </div>
  )
}

// `passage`: the one an Ask citation opened. The stages that draw saved text
// mark it there; the sidebar shows the rest (Cited.tsx).
export function MainPanel({
  item,
  slidesLoading,
  passage,
  ask,
}: {
  item: UIItem
  slidesLoading?: boolean
  passage: Citation | null
  ask?: ReactNode // the button that opens a chat about it, for a stage that reads
}): ReactElement {
  if (['image', 'pdf', 'note'].includes(item.type)) return <OwnPanel item={item} passage={passage} ask={ask} />
  const brand = sourceGlyph(item)
  if (brand === 'github') return <GithubPanel item={item} />
  if (brand === 'reddit') return <RedditPanel item={item} />
  if (isMediaFirst(item) && brand !== 'youtube') return <MediaPanel item={item} slidesLoading={slidesLoading} />
  return <ArticlePanel item={item} passage={passage} ask={ask} />
}
