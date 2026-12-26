import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useToast } from './components/Toast'
import type { Contact, Settings } from './lib/logic'
import { errorText, supabase } from './lib/supabase'

const PAGE = 1000 // tope de filas por pedido de la API

export function useContacts() {
  return useQuery({
    queryKey: ['contacts'],
    queryFn: async () => {
      const all: Contact[] = []
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from('fcrm_contacts')
          .select('id, name, phones, interval_days, last_talked_on, added_on, paused')
          .eq('in_phone', true)
          .order('name').order('id')
          .range(from, from + PAGE - 1)
        if (error) throw error
        all.push(...(data as Contact[]))
        if (data.length < PAGE) return all
      }
    },
  })
}

type Patch = Partial<Pick<Contact, 'interval_days' | 'last_talked_on' | 'paused'>>

/** Guarda al instante en pantalla y vuelve atrás si el servidor lo rechaza. */
export function useUpdateContact() {
  const qc = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: Patch }) => {
      const { error } = await supabase.from('fcrm_contacts').update(patch).eq('id', id).select('id').single()
      if (error) throw error
    },
    onMutate: async ({ id, patch }) => {
      await qc.cancelQueries({ queryKey: ['contacts'] })
      const prev = qc.getQueryData<Contact[]>(['contacts'])
      qc.setQueryData<Contact[]>(['contacts'], (l) => l?.map((c) => (c.id === id ? { ...c, ...patch } : c)))
      return { prev }
    },
    onError: (e, _v, ctx) => {
      qc.setQueryData(['contacts'], ctx?.prev)
      toast(`No se guardó. ${errorText(e)}`)
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['contacts'] }),
  })
}

/** null = la cuenta existe pero no está habilitada para FCRM. */
export function useSettings() {
  return useQuery({
    queryKey: ['settings'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('fcrm_settings').select('notify_hour, max_per_day, last_sync_at, sync_token_hash').maybeSingle()
      if (error) throw error
      return data as Settings | null
    },
  })
}

export function useUpdateSettings(userId: string) {
  const qc = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationFn: async (patch: Partial<Pick<Settings, 'notify_hour' | 'max_per_day'>>) => {
      const { error } = await supabase.from('fcrm_settings').update(patch).eq('user_id', userId).select('user_id').single()
      if (error) throw error
    },
    onError: (e) => toast(`No se guardó. ${errorText(e)}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ['settings'] }),
  })
}
