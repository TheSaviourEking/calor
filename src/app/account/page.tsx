import { redirect } from 'next/navigation'
import { getSession } from '@/lib/auth/session'
import AccountClient from './AccountClient'
import { safeInternalPath } from '@/lib/safe-redirect'

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ redirect?: string }>
}) {
  const session = await getSession()
  // Where to go after signing in: the page that sent the buyer here (the proxy sets
  // ?redirect=, the checkout's sign-in link too), only ever a path on this site
  const next = safeInternalPath((await searchParams).redirect, '/account/orders')

  if (session) {
    redirect(next)
  }

  return <AccountClient next={next} />
}
