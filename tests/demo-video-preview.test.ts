import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DemoVideoPreview } from '@/components/demo-video-preview'
import { expect, test } from 'vitest'
import { videoPreview } from '@/lib/demo-video'

test('[US-12.2] preserves Vimeo unlisted access hashes in the local preview link', () => {
  expect(videoPreview('https://player.vimeo.com/video/123456789?h=abc123def&autoplay=1')?.url).toBe('https://vimeo.com/123456789/abc123def')
  expect(videoPreview('https://vimeo.com/123456789/abc123def')?.url).toBe('https://vimeo.com/123456789/abc123def')
})
test('[US-12.2] Vimeo preview drops unrelated and invalid hash query values', () => {
  expect(videoPreview('https://player.vimeo.com/video/123456789?h=%3Cinvalid%3E&autoplay=1')?.url).toBe('https://vimeo.com/123456789')
})

test('recognizes direct YouTube and Loom videos without carrying unrelated query parameters', () => {
  expect(videoPreview('https://youtu.be/dQw4w9WgXcQ?si=tracking')?.url).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
  expect(videoPreview('https://www.loom.com/embed/0123456789abcdef0123456789abcdef')?.url).toBe('https://www.loom.com/share/0123456789abcdef0123456789abcdef')
})

test('does not preview a provider homepage, a spoofed hostname, or a credentialed URL', () => {
  expect(videoPreview('https://www.youtube.com/')).toBeNull()
  expect(videoPreview('https://youtube.com.example.org/watch?v=dQw4w9WgXcQ')).toBeNull()
  expect(videoPreview('https://user@youtu.be/dQw4w9WgXcQ')).toBeNull()
})


test('demo video shows one link and announces the new tab', () => {
  const html = renderToStaticMarkup(createElement(DemoVideoPreview, { url: 'https://youtu.be/dQw4w9WgXcQ' }))
  expect(html.match(/<a\s/g)).toHaveLength(1)
  expect(html).toContain('target="_blank"')
  expect(html).toContain('noopener noreferrer')
  expect(html).toContain('Opens in a new tab')
})
