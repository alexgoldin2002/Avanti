import { NextRequest } from 'next/server'
import { normalizeAuthPhone } from '@/lib/auth/phone'
import { sendPhoneVerification } from '@/lib/auth/otp-delivery'
import {
  asString,
  authError,
  authOk,
  enforceAuthRateLimit,
  honeypotTriggered,
  readJsonBody,
  requestIsSameOrigin,
} from '@/lib/auth/server'

export const dynamic = 'force-dynamic'

const GENERIC = 'If that number has an account, we sent a verification code.'

export async function POST(request: NextRequest) {
  if (!requestIsSameOrigin(request)) {
    return authError('Request blocked.', 403)
  }

  const body = await readJsonBody(request)
  if (!body) return authError('Invalid request.')
  if (honeypotTriggered(body)) {
    return authOk({ message: GENERIC })
  }

  const phone = normalizeAuthPhone({
    phone: asString(body.phone),
    countryCode: asString(body.countryCode),
    localNumber: asString(body.localNumber),
  })
  if (!phone) return authError('Enter a valid phone number.')
  if (!(await enforceAuthRateLimit('reset', request, phone))) {
    return authError('Too many attempts. Wait a few minutes and try again.', 429)
  }

  const sent = await sendPhoneVerification({ phone, purpose: 'reset' })
  if (!sent.ok && process.env.NODE_ENV === 'production') {
    return authOk({ message: GENERIC, phone })
  }
  if (!sent.ok) {
    return authError(sent.error || 'Could not send the verification text.')
  }

  return authOk({
    message: GENERIC,
    phone,
    maskedPhone: sent.maskedPhone,
    delivery: sent.delivery,
    needsVerification: true,
    ...(sent.devCode ? { devCode: sent.devCode } : {}),
  })
}
