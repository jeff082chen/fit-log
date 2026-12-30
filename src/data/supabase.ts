// Supabase 端的實作：讀取全部資料、送出單一操作。
import { site } from '../domain/family'
import { createClient, type PostgrestError } from '@supabase/supabase-js'
import {
  emptyState,
  SendError,
  TABLES,
  type Backend,
  type DataState,
  type Op,
  type Row,
  type Table,
} from './store'

// 這兩個值是 Supabase 設計給前端使用的公開設定；資料由登入＋資料列權限（RLS）保護。
export const SUPABASE_URL = 'https://pagfhiqhoxschnzwnbak.supabase.co'
export const SUPABASE_KEY = 'sb_publishable_ItD5M8TkCr1AXG52Oz83Gg_d1Vz9c2I'

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    ...(site.storageKey ? { storageKey: site.storageKey } : {}),
  },
})

/** App 新增的飲食紀錄在伺服器編號前，本機 id 為 "c:" + client_id */
export const LOCAL_FOOD_PREFIX = 'c:'

/** 依 HTTP 狀態分類錯誤：連線問題、逾時、登入過期稍後重試；其餘視為伺服器拒絕 */
function classify(error: PostgrestError | Error, status?: number): SendError {
  const retry = !status || status >= 500 || status === 401 || status === 408 || status === 429
  return new SendError(error.message, retry ? 'network' : 'rejected')
}

async function check<T extends { error: PostgrestError | null; status: number }>(
  p: PromiseLike<T>,
): Promise<T> {
  let res: T
  try {
    res = await p
  } catch (e) {
    throw new SendError((e as Error).message, 'network')
  }
  if (res.error) throw classify(res.error, res.status)
  return res
}

async function fetchTable(table: Table): Promise<Row[]> {
  const out: Row[] = []
  const page = 1000
  for (let from = 0; ; from += page) {
    const { data } = await check(
      supabase
        .from(table)
        .select('*')
        .order('id')
        .range(from, from + page - 1),
    )
    out.push(...((data ?? []) as Row[]))
    if (!data || data.length < page) break
  }
  return out
}

async function userId(): Promise<string> {
  const { data } = await supabase.auth.getSession()
  const id = data.session?.user.id
  if (!id) throw new SendError('登入已過期，請重新登入', 'network')
  return id
}

const isLocalFood = (table: Table, id: string | number) =>
  table === 'food_logs' && typeof id === 'string' && id.startsWith(LOCAL_FOOD_PREFIX)
const clientIdOf = (id: string | number) => String(id).slice(LOCAL_FOOD_PREFIX.length)

export function supabaseBackend(owner: string, family: boolean): Backend {
  const tables = TABLES.filter((t) => !family || ['body_metrics', 'food_logs', 'food_gaps'].includes(t))
  const guard = async () => {
    if ((await userId()) !== owner) throw new SendError('登入帳號已變更', 'network')
  }
  return {
    async fetchAll(): Promise<DataState> {
      await guard()
      const state = emptyState()
      const [settingsRes, ...lists] = await Promise.all([
        check(supabase.from('settings').select('*').maybeSingle()),
        ...tables.map((t) => fetchTable(t)),
      ])
      let settings = settingsRes.data as Record<string, unknown> | null
      if (!settings) {
        // 第一次登入：建立預設設定（重複執行也不會出錯）
        await check(supabase.from('settings').upsert({ user_id: owner }, { ignoreDuplicates: true }))
        settings = (await check(supabase.from('settings').select('*').maybeSingle())).data
      }
      if (settings?.user_id !== owner) throw new SendError('登入帳號已變更', 'network')
      state.settings = settings
      await guard()
      tables.forEach((t, i) => {
        for (const r of lists[i]) state.tables[t].set(r.id, r)
      })
      return state
    },

    async sendGroup(ops: Op[]) {
      await guard()
      if (family) throw new SendError('沒有訓練功能', 'rejected')
      await check(supabase.rpc('commit_workout_ops', { p_ops: ops }))
    },

    async send(op: Op): Promise<void> {
      await guard()
      if (family && op.kind !== 'settings' && (!('table' in op) || !tables.includes(op.table)))
        throw new SendError('不支援的項目', 'rejected')
      switch (op.kind) {
        case 'upsert': {
          if (op.table === 'food_gaps') {
            for (const row of op.rows) {
              const { date, meal, note } = row
              // 同日同餐已有標記時保留舊備註。查回該筆後才認定重送成功。復原解除時帶回原備註。
              const res = await supabase
                .from('food_gaps')
                .insert({ user_id: owner, date, meal, note: note ?? null })
              if (res.error?.code === '23505') {
                const q = supabase.from('food_gaps').select('id').eq('date', date)
                await check((meal == null ? q.is('meal', null) : q.eq('meal', meal)).single())
              } else if (res.error) throw classify(res.error, res.status)
            }
            return
          }
          if (op.table === 'food_logs') {
            const local = op.rows.filter((r) => isLocalFood('food_logs', r.id))
            const known = op.rows.filter((r) => !isLocalFood('food_logs', r.id))
            if (local.length) {
              const rows = local.map(({ id, ...rest }) => ({
                ...rest,
                user_id: owner,
                client_id: clientIdOf(id),
              }))
              await check(supabase.from('food_logs').upsert(rows, { onConflict: 'client_id' }))
            }
            for (const { id, ...rest } of known)
              await check(supabase.from('food_logs').update(rest).eq('id', id))
            return
          }
          await check(
            supabase
              .from(op.table)
              .upsert(
                op.table === 'body_metrics' ? op.rows.map((row) => ({ ...row, user_id: owner })) : op.rows,
                { onConflict: 'id' },
              ),
          )
          return
        }
        case 'update': {
          const q = supabase.from(op.table).update(op.patch)
          await check(isLocalFood(op.table, op.id) ? q.eq('client_id', clientIdOf(op.id)) : q.eq('id', op.id))
          return
        }
        case 'delete': {
          if (op.table === 'food_gaps') {
            for (const id of op.ids) {
              if (typeof id === 'string' && id.startsWith('gap:')) {
                const [, date, meal] = id.split(':')
                const q = supabase.from('food_gaps').delete().eq('user_id', owner).eq('date', date)
                await check(meal ? q.eq('meal', meal) : q.is('meal', null))
              } else await check(supabase.from('food_gaps').delete().eq('id', id))
            }
            return
          }
          const local = op.ids.filter((id) => isLocalFood(op.table, id)).map(clientIdOf)
          const ids = op.ids.filter((id) => !isLocalFood(op.table, id))
          if (local.length) await check(supabase.from(op.table).delete().in('client_id', local))
          if (ids.length) await check(supabase.from(op.table).delete().in('id', ids))
          return
        }
        case 'settings':
          await check(
            supabase.from('settings').upsert({ ...op.patch, user_id: owner }, { onConflict: 'user_id' }),
          )
          return
        case 'apply_plan':
          await check(
            supabase.rpc('apply_plan', { p_exercise: op.exercise_id, p_plan: op.plan, p_event: op.event }),
          )
          return
      }
    },
  }
}
export async function restoreBackup(data: unknown): Promise<Record<string, number>> {
  const { data: res } = await check(supabase.rpc('restore_backup', { p_data: data }))
  return res as Record<string, number>
}
