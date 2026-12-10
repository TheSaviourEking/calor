import { createHash, timingSafeEqual } from 'crypto'

// Cron endpoints are called by the server crontab with
// `Authorization: Bearer $CRON_SECRET` (see deploy/calor-jobs.cron).
// Fails closed: with no secret configured, nothing is authorized.

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest()
}

export function isAuthorizedCron(request: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false

  const received = request.headers.get('authorization') ?? ''
  const expected = `Bearer ${secret}`

  return timingSafeEqual(digest(received), digest(expected))
}
