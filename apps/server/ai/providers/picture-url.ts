// A picture on disk as the data: URL a vision model is sent.
import { readFile } from 'node:fs/promises'
import path from 'node:path'

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
}

export async function pictureUrl(file: string): Promise<string> {
  const mime = MIME[path.extname(file).toLowerCase()] || 'image/png'
  return `data:${mime};base64,${(await readFile(file)).toString('base64')}`
}
