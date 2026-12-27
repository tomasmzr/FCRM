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
          .select('id, name, phones, interval_days, last_talked_on, added_on, paused, skipped_on, birthday, birthday_omitted')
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

type Patch = Partial<Pick<Contact, 'interval_days' | 'last_talked_on' | 'paused' | 'birthday_omitted'>>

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
        .from('fcrm_settings').select('notify_hour, max_per_day, default_days, last_sync_at, sync_token_hash').maybeSingle()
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

/** Devuelve el id de la siguiente persona, o null si no queda nadie pendiente. */
export function useSwapContact() {
  const qc = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase.rpc('fcrm_swap', { p_contact: id })
      if (error) throw error
      return data as string | null
    },
    onError: (e) => toast(`No se pudo cambiar. ${errorText(e)}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ['contacts'] }),
  })
}

export function useSetDefaultDays() {
  const qc = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationFn: async (v: { days: number; apply: boolean }) => {
      const { data, error } = await supabase.rpc('fcrm_set_default_days', { p_days: v.days, p_apply: v.apply })
      if (error) throw error
      return data as number
    },
    onSuccess: (n, v) => toast(v.apply ? `Listo: ${n} contactos pasaron a ${v.days} días` : `Los nuevos van a entrar con ${v.days} días`),
    onError: (e) => toast(`No se guardó. ${errorText(e)}`),
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: ['settings'] }), qc.invalidateQueries({ queryKey: ['contacts'] })]),
  })
}
