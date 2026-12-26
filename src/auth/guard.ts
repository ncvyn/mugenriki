import { isApproved } from './approved'
import type { Auth } from './index'

export interface ApprovedUser {
  id: string
  name: string
  email: string
}

export async function getApprovedUser(
  auth: Auth,
  headers: Headers,
  approvedEmails: string | null | undefined,
): Promise<ApprovedUser | null> {
  const session = await auth.api.getSession({ headers })
  const user = session?.user
  if (!user || !user.emailVerified) return null
  if (!isApproved(user.email, approvedEmails)) return null
  return { id: user.id, name: user.name, email: user.email }
}
