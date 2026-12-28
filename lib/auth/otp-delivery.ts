import { sendSms } from '@/lib/sms/send-sms'
import { createAuthAnonClient, isPhoneProviderDisabled } from '@/lib/auth/server'
import { generateOtpCode, hashOtpCode, maskPhone } from '@/lib/auth/phone'

export type OtpPurpose = 'signup' | 'reset'

export type OtpSendResult = {
  ok: boolean
  delivery: 'sms' | 'supabase' | 'dev'
  error?: string
  devCode?: string
  maskedPhone: string
}

function smsConfigured(): boolean {
  return Boolean(
    process.env.TWILIO_ACCOUNT_SID?.trim() &&
    process.env.TWILIO_AUTH_TOKEN?.trim() &&
    process.env.TWILIO_PHONE_NUMBER?.trim(),
  )
}

export async function phoneProviderEnabled(): Promise<boolean> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) return false
  try {
    const response = await fetch(`${url.replace(/\/$/, '')}/auth/v1/settings`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      cache: 'no-store',
    })
    if (!response.ok) return false
    const settings = await response.json()
    return Boolean(settings?.external?.phone)
  } catch {
    return false
  }
}

export async function sendPhoneVerification(options: {
  phone: string
  purpose: OtpPurpose
  native?: boolean
}): Promise<OtpSendResult> {
  const maskedPhone = maskPhone(options.phone)
  const native = options.native ?? await phoneProviderEnabled()

  if (native && options.purpose === 'signup') {
    return { ok: true, delivery: 'supabase', maskedPhone }
  }

  if (native && options.purpose === 'reset') {
    const supabase = createAuthAnonClient()
    const { error } = await supabase.auth.signInWithOtp({
      phone: options.phone,
      options: { shouldCreateUser: false },
    })
    if (error) {
      if (isPhoneProviderDisabled(error.message)) {
        // Fall through to the app challenge path.
      } else {
        return { ok: true, delivery: 'supabase', maskedPhone }
      }
    } else {
      return { ok: true, delivery: 'supabase', maskedPhone }
    }
  }

  const code = generateOtpCode()
  const supabase = createAuthAnonClient()
  const { error } = await supabase.rpc('create_phone_auth_challenge', {
    p_phone: options.phone,
    p_purpose: options.purpose,
    p_code_hash: hashOtpCode(options.phone, options.purpose, code),
    p_ttl_seconds: 600,
  })
  if (error) {
    return { ok: false, delivery: 'sms', error: 'Could not start verification. Try again.', maskedPhone }
  }

  if (smsConfigured()) {
    const sms = await sendSms({
      to: options.phone,
      body: `Your Avanti verification code is ${code}. It expires in 10 minutes.`,
      messageType: options.purpose === 'signup' ? 'auth_signup' : 'auth_reset',
    })
    if (!sms.ok) {
      return { ok: false, delivery: 'sms', error: 'Could not send the verification text. Try again.', maskedPhone }
    }
    return { ok: true, delivery: 'sms', maskedPhone }
  }

  if (process.env.NODE_ENV !== 'production') {
    console.info(`[auth] development verification code for ${maskedPhone}: ${code}`)
    return { ok: true, delivery: 'dev', devCode: code, maskedPhone }
  }

  return {
    ok: false,
    delivery: 'sms',
    error: 'Text verification is not configured yet. Enable phone sign-in and an SMS provider.',
    maskedPhone,
  }
}

export async function verifyAppChallenge(phone: string, purpose: OtpPurpose, code: string): Promise<boolean> {
  const supabase = createAuthAnonClient()
  const { data, error } = await supabase.rpc('verify_phone_auth_challenge', {
    p_phone: phone,
    p_purpose: purpose,
    p_code_hash: hashOtpCode(phone, purpose, code),
  })
  if (error) return false
  return data === true
}
