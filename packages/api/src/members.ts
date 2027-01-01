// The people who share a library, and the invitations to it.

// Someone who shares the library. The owner is one of them.
export interface Member {
  id: string
  email: string
  owner: boolean
  joinedAt: string
}
export interface Invite {
  id: string
  createdAt: string
  expiresAt: string
}
export interface Members {
  members: Member[]
  invites: Invite[] // not yet accepted, and still good
}
// Only the answer that makes an invitation carries its token: the link is
// `<address>/join#<token>`.
export interface NewInvite {
  invite: Invite
  token: string
}
