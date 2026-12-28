/** Only our own pages: a browser always sends its origin with a POST. */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin')
  try {
    return !!origin && new URL(origin).host === req.headers.get('host')
  } catch {
    return false
  }
}

export const ipOf = (req: Request) => req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'local'
