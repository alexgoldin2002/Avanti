import { NextRequest } from 'next/server'
import { normalizeAuthPhone } from '@/lib/auth/phone'
import { phoneProviderEnabled, sendPhoneVerification } from '@/lib/auth/otp-delivery'
import {
  asString,
  authError,
  authOk,
  createAuthServerClient,
  enforceAuthRateLimit,
  honeypotTriggered,
  readJsonBody,
  requestIsSameOrigin,
} from '@/lib/auth/server'

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  if (!requestIsSameOrigin(request)) {
    return authError('Request blocked.', 403)
  }

  const body = await readJsonBody(request)
  if (!body) return authError('Invalid request.')
  if (honeypotTriggered(body)) {
    return authOk({ maskedPhone: 'your phone' })
  }

  const phone = normalizeAuthPhone({
    phone: asString(body.phone),
    countryCode: asString(body.countryCode),
    localNumber: asString(body.localNumber),
  })
  const purpose = asString(body.purpose) === 'reset' ? 'reset' : 'signup'
  if (!phone) return authError('Enter a valid phone number.')
  if (!(await enforceAuthRateLimit('otp', request, phone))) {
    return authError('Wait a minute before requesting another code.', 429)
  }

  const native = await phoneProviderEnabled()
  if (native && purpose === 'signup') {
    const supabase = await createAuthServerClient()
    const { error } = await supabase.auth.resend({ type: 'sms', phone })
    if (!error) {
      return authOk({ delivery: 'supabase', phone })
    }
  }

  const sent = await sendPhoneVerification({ phone, purpose, native })
  if (!sent.ok) return authError(sent.error || 'Could not send a new code.')

  return authOk({
    delivery: sent.delivery,
    phone,
    maskedPhone: sent.maskedPhone,
    ...(sent.devCode ? { devCode: sent.devCode } : {}),
  })
}
