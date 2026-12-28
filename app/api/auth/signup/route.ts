import { NextRequest } from 'next/server'
import { validateSignupPassword } from '@/lib/auth/password-strength'
import { normalizeAuthPhone } from '@/lib/auth/phone'
import { phoneProviderEnabled, sendPhoneVerification } from '@/lib/auth/otp-delivery'
import {
  asString,
  authError,
  authOk,
  createAuthServerClient,
  enforceAuthRateLimit,
  honeypotTriggered,
  isPhoneProviderDisabled,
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
    return authOk({ needsVerification: true, maskedPhone: 'your phone' })
  }

  const channel = asString(body.channel) === 'email' ? 'email' : 'phone'
  const password = asString(body.password)
  const confirmPassword = asString(body.confirmPassword)
  const email = asString(body.email).trim().toLowerCase()
  const phone = normalizeAuthPhone({
    phone: asString(body.phone),
    countryCode: asString(body.countryCode),
    localNumber: asString(body.localNumber),
  })

  if (password !== confirmPassword) {
    return authError('Passwords do not match.')
  }

  if (channel === 'email') {
    if (!email || !email.includes('@')) return authError('Enter a valid email address.')
    const passwordError = validateSignupPassword(password, email)
    if (passwordError) return authError(passwordError)
    if (!(await enforceAuthRateLimit('signup', request, email))) {
      return authError('Too many attempts. Wait a few minutes and try again.', 429)
    }

    const supabase = await createAuthServerClient()
    const { data, error } = await supabase.auth.signUp({ email, password })
    if (error) {
      const message = error.message.toLowerCase().includes('already')
        ? 'An account with this email already exists. Sign in instead.'
        : 'Could not create the account. Try again.'
      return authError(message)
    }
    return authOk({
      needsVerification: !data.session,
      channel: 'email',
    })
  }

  if (!phone) return authError('Enter a valid phone number.')
  const passwordError = validateSignupPassword(password, undefined, phone)
  if (passwordError) return authError(passwordError)
  if (!(await enforceAuthRateLimit('signup', request, phone))) {
    return authError('Too many attempts. Wait a few minutes and try again.', 429)
  }
  if (!(await enforceAuthRateLimit('otp', request, phone))) {
    return authError('Too many verification texts. Wait a few minutes and try again.', 429)
  }

  const native = await phoneProviderEnabled()
  if (native) {
    const supabase = await createAuthServerClient()
    const { data, error } = await supabase.auth.signUp({
      phone,
      password,
      options: { data: { phone, auth_channel: 'phone' } },
    })
    if (error) {
      if (isPhoneProviderDisabled(error.message)) {
        // Continue with the app verification path below.
      } else if (error.message.toLowerCase().includes('already')) {
        return authError('An account with this number already exists. Sign in instead.')
      } else {
        return authError('Could not create the account. Try again.')
      }
    } else {
      const confirmed = Boolean(data.user?.phone_confirmed_at)
      if (data.session && confirmed) {
        return authOk({ needsVerification: false, channel: 'phone' })
      }
      return authOk({
        needsVerification: true,
        channel: 'phone',
        delivery: 'supabase',
        phone,
      })
    }
  }

  const sent = await sendPhoneVerification({ phone, purpose: 'signup', native: false })
  if (!sent.ok) return authError(sent.error || 'Could not send the verification text.')

  return authOk({
    needsVerification: true,
    channel: 'phone',
    delivery: sent.delivery,
    phone,
    maskedPhone: sent.maskedPhone,
    ...(sent.devCode ? { devCode: sent.devCode } : {}),
  })
}
