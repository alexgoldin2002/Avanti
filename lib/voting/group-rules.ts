import { supabase } from '@/lib/supabase'

export type VoteRule = 'majority_veto' | 'majority' | 'everyone'

export type GroupRulesState = {
  /** The rule in the lead, or the locked rule once voting has opened. */
  rule: VoteRule
  locked: boolean
  canChoose: boolean
  myChoice: VoteRule | null
  organizerChoice: VoteRule | null
  counts: Record<VoteRule, number>
  voters: number
  vetoesUsed: number
  canVeto: boolean
  placesLeft: number
  offTheList: string[]
}

export const VOTE_RULES: { id: VoteRule; title: string; description: string; hint: string }[] = [
  {
    id: 'majority_veto',
    title: 'Majority, with one veto each',
    description: 'Most votes wins. Everyone can privately take one place off the list.',
    hint: 'Good for most groups',
  },
  {
    id: 'majority',
    title: 'Majority only',
    description: 'Most votes wins, with no vetoes.',
    hint: 'Good for big groups',
  },
  {
    id: 'everyone',
    title: 'Everyone has to agree',
    description: 'One no takes a place off the list.',
    hint: 'Best for two to four people',
  },
]

export function voteRuleTitle(rule: VoteRule): string {
  return VOTE_RULES.find(r => r.id === rule)?.title ?? 'Majority only'
}

/** Returns null when the rules can't be loaded, so pages can carry on without them. */
export async function fetchGroupRules(tripId: string): Promise<GroupRulesState | null> {
  const { data, error } = await supabase.rpc('group_rules_state', { p_trip_id: tripId })
  if (error) {
    console.warn('Group rules unavailable:', error.message)
    return null
  }
  return data as GroupRulesState
}

export async function chooseVoteRule(tripId: string, rule: VoteRule): Promise<GroupRulesState> {
  const { data, error } = await supabase.rpc('choose_vote_rule', { p_trip_id: tripId, p_rule: rule })
  if (error) throw new Error(error.message)
  return data as GroupRulesState
}

export async function vetoDestination(destinationId: string): Promise<GroupRulesState> {
  const { data, error } = await supabase.rpc('veto_destination', { p_destination_id: destinationId })
  if (error) throw new Error(error.message)
  return data as GroupRulesState
}
