// Whose key it is, by how it starts. One rule for the server, which sends it
// there, and the page, which says so before it is sent.
//
// Null for a key that could be from more than one service. The person is asked
// then; the key is never tried around to see who takes it, which would hand it
// to companies it does not belong to.
export function serviceOfKey<S extends { keyPrefixes: string[] }>(key: string, services: S[]): S | null {
  const k = key.trim()
  return services.find(s => s.keyPrefixes.some(p => k.startsWith(p))) ?? null
}
