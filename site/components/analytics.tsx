import Script from 'next/script'

// Opt-in via env vars. Forks don't inherit analytics — set your own:
//   NEXT_PUBLIC_UMAMI_WEBSITE_ID
//   NEXT_PUBLIC_UMAMI_URL
export function Analytics() {
  const websiteId = process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID
  const scriptUrl = process.env.NEXT_PUBLIC_UMAMI_URL

  if (!websiteId || !scriptUrl) return null

  // Umami serves its heatmap recorder beside script.js, and it relies on the
  // session script.js creates. A renamed tracker script gets no recorder.
  const recorderUrl = scriptUrl.endsWith('/script.js')
    ? scriptUrl.replace(/script\.js$/, 'recorder.js')
    : null

  return (
    <>
      <Script
        src={scriptUrl}
        data-website-id={websiteId}
        strategy="afterInteractive"
      />
      {recorderUrl && (
        <Script
          src={recorderUrl}
          data-website-id={websiteId}
          strategy="afterInteractive"
        />
      )}
    </>
  )
}
