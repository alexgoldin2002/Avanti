'use client'

import { useEffect, useMemo, useState } from 'react'
import { PHONE_COUNTRY_CODES } from '@/lib/phone'
import { SIGNUP_PASSWORD_HINT, validateSignupPassword } from '@/lib/auth/password-strength'
import { supabase } from '@/lib/supabase'
import { authCallbackUrl } from '@/lib/auth/oauth'

type AuthMode = 'signin' | 'signup'
type AuthStep = 'form' | 'verify' | 'recover' | 'reset'
type AuthChannel = 'phone' | 'email'

type AuthFormProps = {
  mode: AuthMode
  nextPath?: string | null
  onModeChange?: (mode: AuthMode) => void
  onSuccess?: () => void | Promise<void>
  variant?: 'card' | 'plain'
}

async function postAuth(path: string, body: Record<string, unknown>) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : 'Something went wrong. Try again.')
  }
  return data as Record<string, unknown>
}

export default function AuthForm({
  mode,
  nextPath,
  onModeChange,
  onSuccess,
  variant = 'card',
}: AuthFormProps) {
  const [step, setStep] = useState<AuthStep>('form')
  const [channel, setChannel] = useState<AuthChannel>('phone')
  const [countryKey, setCountryKey] = useState('United States|+1')
  const countryCode = countryKey.split('|')[1] || '+1'
  const [localNumber, setLocalNumber] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [token, setToken] = useState('')
  const [website, setWebsite] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [devCode, setDevCode] = useState('')
  const [maskedPhone, setMaskedPhone] = useState('')
  const [resendIn, setResendIn] = useState(0)
  const [verifyPurpose, setVerifyPurpose] = useState<'signup' | 'reset'>('signup')

  const phonePayload = useMemo(() => ({
    countryCode,
    localNumber,
    phone: `${countryCode} ${localNumber}`.trim(),
  }), [countryCode, localNumber])

  useEffect(() => {
    if (resendIn <= 0) return
    const timer = window.setTimeout(() => setResendIn(value => value - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [resendIn])

  const finish = async () => {
    await supabase.auth.getSession()
    if (onSuccess) {
      await onSuccess()
      return
    }
  }

  const startCooldown = () => setResendIn(45)

  const handleGoogle = async () => {
    setError('')
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: authCallbackUrl(nextPath) },
    })
    if (oauthError) setError(oauthError.message)
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    setLoading(true)
    setError('')
    setNotice('')
    try {
      if (step === 'recover') {
        const data = await postAuth('/api/auth/recover', { ...phonePayload, website })
        setMaskedPhone(String(data.maskedPhone || 'your phone'))
        setDevCode(typeof data.devCode === 'string' ? data.devCode : '')
        setVerifyPurpose('reset')
        setStep('verify')
        setNotice(String(data.message || 'If that number has an account, we sent a verification code.'))
        startCooldown()
        return
      }

      if (step === 'verify') {
        if (verifyPurpose === 'reset') {
          setStep('reset')
          return
        }
        await postAuth('/api/auth/verify', {
          ...phonePayload,
          token,
          password,
          purpose: 'signup',
          website,
        })
        await finish()
        return
      }

      if (step === 'reset') {
        await postAuth('/api/auth/reset', {
          ...phonePayload,
          token,
          password,
          confirmPassword,
          website,
        })
        await finish()
        return
      }

      if (mode === 'signup') {
        if (password !== confirmPassword) {
          throw new Error('Passwords do not match.')
        }
        const passwordError = validateSignupPassword(
          password,
          channel === 'email' ? email : undefined,
          channel === 'phone' ? phonePayload.phone : undefined,
        )
        if (passwordError) throw new Error(passwordError)

        const data = await postAuth('/api/auth/signup', {
          channel,
          email,
          password,
          confirmPassword,
          website,
          ...phonePayload,
        })
        if (data.needsVerification) {
          setMaskedPhone(String(data.maskedPhone || 'your phone'))
          setDevCode(typeof data.devCode === 'string' ? data.devCode : '')
          setVerifyPurpose('signup')
          setStep('verify')
          setNotice('Enter the 6-digit code we sent to your phone.')
          startCooldown()
          return
        }
        await finish()
        return
      }

      const data = await postAuth('/api/auth/login', {
        channel,
        email,
        password,
        website,
        ...phonePayload,
      })
      if (data.needsVerification) {
        setVerifyPurpose('signup')
        setStep('verify')
        setNotice('Confirm your phone with the code we sent.')
        startCooldown()
        return
      }
      await finish()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.')
    } finally {
      setLoading(false)
    }
  }

  const handleResend = async () => {
    if (resendIn > 0 || loading) return
    setLoading(true)
    setError('')
    try {
      const data = await postAuth('/api/auth/resend', {
        ...phonePayload,
        purpose: verifyPurpose,
        website,
      })
      setDevCode(typeof data.devCode === 'string' ? data.devCode : '')
      setNotice('A new code is on the way.')
      startCooldown()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resend the code.')
    } finally {
      setLoading(false)
    }
  }

  const inputClass = 'w-full border-b border-border bg-transparent py-2 font-serif text-foreground outline-none'
  const labelClass = 'eyebrow text-muted-foreground block mb-2'
  const buttonClass = 'w-full bg-forest-deep text-cream eyebrow py-4 hover:opacity-90 transition disabled:opacity-50'

  return (
    <div className={variant === 'card' ? '' : ''}>
      {step === 'form' && (
        <>
          <button
            type="button"
            onClick={() => void handleGoogle()}
            className="w-full border border-border px-4 py-3 eyebrow text-muted-foreground hover:bg-ivory transition flex items-center justify-center gap-2 mb-6"
          >
            Continue with Google
          </button>
          <div className="flex items-center gap-4 mb-6">
            <div className="flex-1 h-px bg-border" />
            <span className="eyebrow text-muted-foreground/70">or</span>
            <div className="flex-1 h-px bg-border" />
          </div>
        </>
      )}

      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        <input
          type="text"
          name="website"
          value={website}
          onChange={e => setWebsite(e.target.value)}
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          className="hidden"
        />

        {error && <p className="text-sm text-center text-destructive">{error}</p>}
        {notice && !error && <p className="text-sm text-center text-muted-foreground">{notice}</p>}
        {devCode && (
          <p className="text-sm text-center text-forest-deep">
            Development code: <span className="font-serif tracking-[0.2em]">{devCode}</span>
          </p>
        )}

        {(step === 'form' || step === 'recover') && channel === 'phone' && (
          <div>
            <label className={labelClass}>Phone number</label>
            <div className="flex gap-3 items-end">
              <select
                value={countryKey}
                onChange={e => setCountryKey(e.target.value)}
                aria-label="Country code"
                className="w-[7.5rem] shrink-0 border-b border-border bg-transparent py-2 font-serif text-foreground outline-none cursor-pointer appearance-none pr-4"
              >
                {PHONE_COUNTRY_CODES.map(entry => (
                  <option key={`${entry.country}-${entry.code}`} value={`${entry.country}|${entry.code}`}>
                    {entry.flag} {entry.code}
                  </option>
                ))}
              </select>
              <input
                type="tel"
                required
                autoComplete="tel-national"
                value={localNumber}
                onChange={e => setLocalNumber(e.target.value)}
                className="min-w-0 flex-1 border-b border-border bg-transparent py-2 font-serif text-foreground outline-none"
                placeholder="312 555 0192"
              />
            </div>
          </div>
        )}

        {step === 'form' && channel === 'email' && (
          <div>
            <label className={labelClass}>Email</label>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              className={inputClass}
              placeholder="your@email.com"
            />
          </div>
        )}

        {(step === 'form' || step === 'reset') && (
          <div>
            <label className={labelClass}>{step === 'reset' ? 'New password' : 'Password'}</label>
            <div className="flex items-end gap-3">
              <input
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete={mode === 'signup' || step === 'reset' ? 'new-password' : 'current-password'}
                value={password}
                onChange={e => setPassword(e.target.value)}
                className={`${inputClass} flex-1`}
                placeholder="••••••••"
              />
              <button
                type="button"
                onClick={() => setShowPassword(value => !value)}
                className="eyebrow text-muted-foreground pb-2"
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
            {(mode === 'signup' || step === 'reset') && (
              <p className="mt-2 text-xs text-muted-foreground leading-relaxed">{SIGNUP_PASSWORD_HINT}</p>
            )}
          </div>
        )}

        {((step === 'form' && mode === 'signup') || step === 'reset') && (
          <div>
            <label className={labelClass}>Confirm password</label>
            <input
              type={showPassword ? 'text' : 'password'}
              required
              autoComplete="new-password"
              value={confirmPassword}
              onChange={e => setConfirmPassword(e.target.value)}
              className={inputClass}
              placeholder="••••••••"
            />
          </div>
        )}

        {step === 'verify' && (
          <div>
            <p className="text-sm text-muted-foreground text-center mb-4">
              Enter the 6-digit code sent to {maskedPhone || 'your phone'}.
            </p>
            <label className={labelClass}>Verification code</label>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              value={token}
              onChange={e => setToken(e.target.value.replace(/\D/g, '').slice(0, 6))}
              className={`${inputClass} text-center tracking-[0.35em]`}
              placeholder="123456"
              maxLength={6}
            />
          </div>
        )}

        <button type="submit" disabled={loading || (step === 'verify' && token.length < 6)} className={buttonClass}>
          {loading
            ? 'Please wait...'
            : step === 'verify'
              ? 'Verify and continue'
              : step === 'recover'
                ? 'Send verification code'
                : step === 'reset'
                  ? 'Save new password'
                  : mode === 'signup'
                    ? 'Create account'
                    : 'Sign in'}
        </button>
      </form>

      {step === 'verify' && (
        <div className="mt-4 flex flex-col gap-2">
          <button
            type="button"
            onClick={() => void handleResend()}
            disabled={loading || resendIn > 0}
            className="w-full eyebrow text-muted-foreground disabled:opacity-50"
          >
            {resendIn > 0 ? `Resend code in ${resendIn}s` : 'Resend code'}
          </button>
          <button
            type="button"
            onClick={() => { setStep(verifyPurpose === 'reset' ? 'recover' : 'form'); setToken(''); setError('') }}
            className="w-full eyebrow text-muted-foreground"
          >
            Use a different number
          </button>
        </div>
      )}

      {step === 'form' && mode === 'signin' && channel === 'phone' && (
        <button
          type="button"
          onClick={() => { setStep('recover'); setError(''); setNotice('') }}
          className="w-full mt-4 eyebrow text-muted-foreground hover:text-foreground transition"
        >
          Forgot password?
        </button>
      )}

      {step === 'form' && (
        <button
          type="button"
          onClick={() => {
            setChannel(channel === 'phone' ? 'email' : 'phone')
            setError('')
          }}
          className="w-full mt-3 eyebrow text-muted-foreground hover:text-foreground transition"
        >
          {channel === 'phone' ? 'Use email instead' : 'Use phone instead'}
        </button>
      )}

      {(step === 'recover' || step === 'reset') && (
        <button
          type="button"
          onClick={() => { setStep('form'); setError(''); setNotice(''); setPassword(''); setConfirmPassword('') }}
          className="w-full mt-4 eyebrow text-muted-foreground"
        >
          Back to sign in
        </button>
      )}

      {step === 'form' && onModeChange && (
        <button
          type="button"
          onClick={() => onModeChange(mode === 'signup' ? 'signin' : 'signup')}
          className="w-full mt-4 eyebrow text-muted-foreground hover:text-foreground transition"
        >
          {mode === 'signup' ? 'Already have an account? Sign in' : "Don't have an account? Create one"}
        </button>
      )}
    </div>
  )
}
