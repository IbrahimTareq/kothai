// A picture's address with the key it needs. Only for a path on this server: the
// key must never go to another site, whatever address an item carries.
export function pictureSource(at: { server: string; token: string }, path: string | null | undefined) {
  if (!path || !/^\/(?![/\\])/.test(path)) return undefined
  return { uri: at.server + path, headers: { Authorization: `Bearer ${at.token}` } }
}
