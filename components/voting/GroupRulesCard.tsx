'use client'

import { useEffect, useState } from 'react'
import AvantiCard from '@/app/components/AvantiCard'
import {
  VOTE_RULES,
  chooseVoteRule,
  fetchGroupRules,
  voteRuleTitle,
  type GroupRulesState,
  type VoteRule,
} from '@/lib/voting/group-rules'

type GroupRulesCardProps = {
  tripId: string
  isOrganizer: boolean
  organizerName: string
}

/** Trip settings: the group agrees on how to decide. Tapping an answer saves it. */
export default function GroupRulesCard({ tripId, isOrganizer, organizerName }: GroupRulesCardProps) {
  const [rules, setRules] = useState<GroupRulesState | null>(null)
  const [savingRule, setSavingRule] = useState<VoteRule | null>(null)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    void fetchGroupRules(tripId).then(state => {
      if (active && state) setRules(state)
    })
    return () => {
      active = false
    }
  }, [tripId])

  if (!rules) return null

  const answered = VOTE_RULES.reduce((sum, r) => sum + rules.counts[r.id], 0)
  const canPick = rules.canChoose && !rules.locked
  const current = savingRule ?? rules.myChoice

  const choose = async (rule: VoteRule) => {
    if (savingRule) return
    setOpen(false)
    if (rule === rules.myChoice) return
    setSavingRule(rule)
    setError('')
    try {
      setRules(await chooseVoteRule(tripId, rule))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That didn’t save. Try again.')
    } finally {
      setSavingRule(null)
    }
  }

  return (
    <AvantiCard shade="forest" className="!px-6 !py-5 mb-6">
      <h2 className="eyebrow text-cream/60 block m-0 mb-2">How should the group decide?</h2>

      {canPick && (
        <>
          <p className="text-xs text-cream/75 m-0 mb-3 leading-relaxed">
            {isOrganizer
              ? 'Pick what you’d suggest. Guests can agree or choose another. Most popular wins.'
              : 'Agree or choose another. Most popular wins.'}
          </p>
          <div
            className="mb-3 border border-cream/40"
            onKeyDown={e => {
              if (e.key === 'Escape') setOpen(false)
            }}
          >
            <button
              type="button"
              aria-expanded={open}
              aria-controls="group-rule-options"
              onClick={() => setOpen(!open)}
              className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors duration-200 hover:bg-cream/10"
            >
              <span className="font-serif text-base leading-tight text-cream">
                {current ? voteRuleTitle(current) : 'Choose one'}
              </span>
              <i
                className={`ti ti-chevron-down text-base text-cream/70 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
                aria-hidden
              />
            </button>
            <div
              id="group-rule-options"
              role="group"
              aria-label="How should the group decide?"
              hidden={!open}
              className="border-t border-cream/25"
            >
              {VOTE_RULES.map(rule => {
                const selected = current === rule.id
                const suggested = !isOrganizer && rules.organizerChoice === rule.id
                return (
                  <button
                    key={rule.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => void choose(rule.id)}
                    className={`flex w-full items-start justify-between gap-3 px-3 py-2.5 text-left transition-colors duration-200 ${
                      selected ? 'bg-cream/20' : 'hover:bg-cream/10'
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block font-serif text-base leading-tight text-cream">{rule.title}</span>
                      <span className="block text-xs text-cream/75 mt-0.5 leading-relaxed">{rule.description}</span>
                      <span className="block text-xs text-cream/60">
                        {suggested ? `${organizerName} suggested this` : rule.hint}
                      </span>
                    </span>
                    {selected && <i className="ti ti-check text-base text-cream" aria-hidden />}
                  </button>
                )
              })}
            </div>
          </div>
        </>
      )}

      <p className="font-serif text-base text-cream m-0">
        {rules.locked ? voteRuleTitle(rules.rule) : `In the lead: ${voteRuleTitle(rules.rule)}`}
      </p>
      <p className="text-xs text-cream/75 m-0 mt-0.5 leading-relaxed">
        {rules.locked
          ? 'Voting has started, so this is locked in.'
          : `${answered} of ${rules.voters} ${rules.voters === 1 ? 'person has' : 'people have'} answered. This locks in when voting starts.`}
      </p>

      {error && (
        <p role="alert" className="text-xs text-red-300 m-0 mt-3">
          {error}
        </p>
      )}
    </AvantiCard>
  )
}
