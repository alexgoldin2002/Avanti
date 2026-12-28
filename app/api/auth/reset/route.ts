import { NextRequest } from 'next/server'
import { validateSignupPassword } from '@/lib/auth/password-strength'
import { normalizeAuthPhone, phoneAccountEmail } from '@/lib/auth/phone'
import { phoneProviderEnabled, verifyAppChallenge } from '@/lib/auth/otp-delivery'
import { tryCreateAdminClient } from '@/lib/supabase-admin'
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
    return authError('Could not update the password.')
  }

  const phone = normalizeAuthPhone({
    phone: asString(body.phone),
    countryCode: asString(body.countryCode),
    localNumber: asString(body.localNumber),
  })
  const password = asString(body.password)
  const confirmPassword = asString(body.confirmPassword)
  const token = asString(body.token).replace(/\D/g, '')
  if (!phone) return authError('Enter a valid phone number.')
  if (password !== confirmPassword) return authError('Passwords do not match.')
  const passwordError = validateSignupPassword(password, undefined, phone)
  if (passwordError) return authError(passwordError)
  if (!(await enforceAuthRateLimit('reset', request, phone))) {
    return authError('Too many attempts. Wait a few minutes and try again.', 429)
  }

  const supabase = await createAuthServerClient()
  const native = await phoneProviderEnabled()
  let { data: { user } } = await supabase.auth.getUser()

  if (!user && native && token.length === 6) {
    const verified = await supabase.auth.verifyOtp({ phone, token, type: 'sms' })
    user = verified.data.user
  }

  let challengeAccepted = false
  if (!user && token.length === 6) {
    challengeAccepted = await verifyAppChallenge(phone, 'reset', token)
    if (!challengeAccepted) return authError('That code is invalid or expired.')
  }

  if (!user && !challengeAccepted) {
    return authError('Verify the code again, then set a new password.')
  }

  if (user) {
    const { error } = await supabase.auth.updateUser({ password })
    if (error) return authError('Could not update the password. Try again.')
    return authOk({ channel: 'phone' })
  }

  const admin = tryCreateAdminClient()
  if (!admin) {
    return authError('Verify the code again, then set a new password.')
  }

  const email = phoneAccountEmail(phone)
  const { data } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 })
  const match = data.users.find(candidate =>
    candidate.phone === phone ||
    candidate.email === email ||
    candidate.user_metadata?.phone === phone,
  )
  if (!match) {
    return authError('Could not update the password. Try again.')
  }

  const { error } = await admin.auth.admin.updateUserById(match.id, { password })
  if (error) return authError('Could not update the password. Try again.')

  const login = await supabase.auth.signInWithPassword(
    match.phone ? { phone, password } : { email: match.email || email, password },
  )
  if (login.error) {
    return authOk({ passwordUpdated: true, needsSignIn: true })
  }
  return authOk({ channel: 'phone' })
}
