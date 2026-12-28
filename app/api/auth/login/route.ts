import { NextRequest } from 'next/server'
import { normalizeAuthPhone, phoneAccountEmail } from '@/lib/auth/phone'
import { phoneProviderEnabled } from '@/lib/auth/otp-delivery'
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
  phone: string | null | undefined,
) {
  if (!phone) return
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
    await sleep(400)
    return authError('Phone number or password is incorrect.', 401)
  }

  const channel = asString(body.channel) === 'email' ? 'email' : 'phone'
  const password = asString(body.password)
  const email = asString(body.email).trim().toLowerCase()
  const phone = normalizeAuthPhone({
    phone: asString(body.phone),
    countryCode: asString(body.countryCode),
    localNumber: asString(body.localNumber),
  })

  if (!password) return authError('Enter your password.')

  const identity = channel === 'email' ? email : phone
  if (!identity) {
    return authError(channel === 'email' ? 'Enter a valid email address.' : 'Enter a valid phone number.')
  }
  if (!(await enforceAuthRateLimit('login', request, identity))) {
    return authError('Too many attempts. Wait a few minutes and try again.', 429)
  }

  const supabase = await createAuthServerClient()
  const invalid = channel === 'email'
    ? 'Email or password is incorrect.'
    : 'Phone number or password is incorrect.'

  if (channel === 'email') {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })
    if (error || !data.user) {
      await sleep(350)
      return authError(invalid, 401)
    }
    return authOk({ channel: 'email' })
  }

  const native = await phoneProviderEnabled()
  if (native) {
    const nativeLogin = await supabase.auth.signInWithPassword({ phone: phone!, password })
    if (!nativeLogin.error && nativeLogin.data.user) {
      if (!nativeLogin.data.user.phone_confirmed_at) {
        await supabase.auth.signOut()
        return authOk({
          needsVerification: true,
          channel: 'phone',
          phone,
          delivery: 'supabase',
        })
      }
      await syncPhoneProfile(supabase, nativeLogin.data.user.id, nativeLogin.data.user.phone || phone)
      return authOk({ channel: 'phone' })
    }
  }

  const fallback = await supabase.auth.signInWithPassword({
    email: phoneAccountEmail(phone!),
    password,
  })
  if (fallback.error || !fallback.data.user) {
    await sleep(350)
    return authError(invalid, 401)
  }

  await syncPhoneProfile(
    supabase,
    fallback.data.user.id,
    (fallback.data.user.user_metadata?.phone as string | undefined) || phone,
  )
  return authOk({ channel: 'phone' })
}
