import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL || 'https://woszrhhoihgemzqzwfax.supabase.co'
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_LrAHG9JkkJmHztjc5ejCGQ_HqPZNW3P'
export const supabase = createClient(url, key)

export async function rpc(name, payload) {
  const { data, error } = await supabase.rpc(name, payload)
  if (error?.code === 'PGRST202') {
    throw new Error('The competition database has not been set up yet. Practice mode is available.')
  }
  if (error) throw new Error(error.message)
  return data
}

export function formatTime(milliseconds, hours = false) {
  const total = Math.max(0, Math.floor(milliseconds / 1000))
  const pad = number => String(number).padStart(2, '0')
  return hours
    ? [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60].map(pad).join(':')
    : [Math.floor(total / 60), total % 60].map(pad).join(':')
}
