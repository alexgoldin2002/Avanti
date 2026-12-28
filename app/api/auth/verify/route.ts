import { NextRequest } from 'next/server'
import { validateSignupPassword } from '@/lib/auth/password-strength'
import { normalizeAuthPhone, phoneAccountEmail } from '@/lib/auth/phone'
import { phoneProviderEnabled, verifyAppChallenge } from '@/lib/auth/otp-delivery'
import {
  asString,
  authError,
  authOk,
  createAuthServerClient,
  enforceAuthRateLimit,
  honeypotTriggered,
  readJsonBody,
  requestIsSameOrigin,
  sleep,
} from '@/lib/auth/server'
import { e164ToDisplay } from '@/lib/phone'

export const dynamic = 'force-dynamic'

async function syncPhoneProfile(
  supabase: Awaited<ReturnType<typeof createAuthServerClient>>,
  userId: string,
  phone: string,
) {
  const displayPhone = e164ToDisplay(phone)
  const { data: existing } = await supabase
    .from('user_profiles')
    .select('user_id')
    .eq('user_id', userId)
    .maybeSingle()

  if (existing) {
    await supabase.from('user_profiles').update({ phone: displayPhone }).eq('user_id', userId)
    return
  }

  const insert = await supabase.from('user_profiles').insert({
    user_id: userId,
    phone: displayPhone,
    sms_notifications_enabled: true,
    profile_complete: false,
  })
  if (insert.error) {
    await supabase.from('user_profiles').insert({
      user_id: userId,
      phone: displayPhone,
      profile_complete: false,
    })
  }
}

export async function POST(request: NextRequest) {
  if (!requestIsSameOrigin(request)) {
    return authError('Request blocked.', 403)
  }

  const body = await readJsonBody(request)
  if (!body) return authError('Invalid request.')
  if (honeypotTriggered(body)) {
    await sleep(300)
    return authError('That code is invalid or expired.')
  }

  const phone = normalizeAuthPhone({
    phone: asString(body.phone),
    countryCode: asString(body.countryCode),
    localNumber: asString(body.localNumber),
  })
  const token = asString(body.token).replace(/\D/g, '')
  const password = asString(body.password)
  const purpose = asString(body.purpose) === 'reset' ? 'reset' : 'signup'

  if (!phone) return authError('Enter a valid phone number.')
  if (token.length !== 6) return authError('Enter the 6-digit code.')
  if (!(await enforceAuthRateLimit('verify', request, phone))) {
    return authError('Too many attempts. Wait a few minutes and try again.', 429)
  }

  const native = await phoneProviderEnabled()
  const supabase = await createAuthServerClient()

  if (native) {
    const { data, error } = await supabase.auth.verifyOtp({
      phone,
      token,
      type: 'sms',
    })
    if (!error && data.user) {
      if (purpose === 'reset') {
        return authOk({ verified: true, purpose: 'reset', channel: 'phone' })
      }
      await syncPhoneProfile(supabase, data.user.id, data.user.phone || phone)
      return authOk({ verified: true, purpose: 'signup', channel: 'phone' })
    }
  }

  const accepted = await verifyAppChallenge(phone, purpose, token)
  if (!accepted) {
    await sleep(300)
    return authError('That code is invalid or expired.')
  }

  if (purpose === 'reset') {
    return authOk({ verified: true, purpose: 'reset', channel: 'phone', appChallenge: true })
  }

  const passwordError = validateSignupPassword(password, undefined, phone)
  if (passwordError) return authError(passwordError)

  const { data, error } = await supabase.auth.signUp({
    email: phoneAccountEmail(phone),
    password,
    options: { data: { phone, auth_channel: 'phone' } },
  })
  if (error) {
    if (error.message.toLowerCase().includes('already')) {
      return authError('An account with this number already exists. Sign in instead.')
    }
    return authError('Could not finish creating the account. Try again.')
  }

  if (!data.session) {
    const login = await supabase.auth.signInWithPassword({
      email: phoneAccountEmail(phone),
      password,
    })
    if (login.error || !login.data.user) {
      return authError('Account created. Sign in to continue.')
    }
    await syncPhoneProfile(supabase, login.data.user.id, phone)
    return authOk({ verified: true, purpose: 'signup', channel: 'phone' })
  }

  if (data.user) {
    await syncPhoneProfile(supabase, data.user.id, phone)
  }
  return authOk({ verified: true, purpose: 'signup', channel: 'phone' })
}
