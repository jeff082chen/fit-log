export const CATEGORIES = ['腿', '推', '拉', '引體', '核心'] as const
export type Category = (typeof CATEGORIES)[number]
export const SIDES = ['雙', '左', '右'] as const
export type Side = (typeof SIDES)[number]
export const RESET = '開始新 Cycle'

/** 訓練類別完成時，自動記到每日紀錄的項目名稱 */
export const CATEGORY_TO_ITEM: Record<Category, string> = {
  腿: '腿',
  推: '推',
  拉: '拉',
  引體: '輔助引體',
  核心: '核心',
}

export interface SetEntry {
  kg: number | null
  reps: number | null
  /** 只標在最後一組：這組做到力竭 */
  failure?: boolean
}

/** 動作的訓練目標（漸進用） */
export interface ExerciseTarget {
  /** 目前重量（總重；自重動作的輔助為負數） */
  weight: number | null
  sets: number | null
  reps: number | null
  /** 目前重量的起算日：只看這天（含）之後的紀錄；null＝全部紀錄 */
  since: string | null
  /** 手動取消轉換的日期：只看這天之後的紀錄 */
  cancelled: string | null
}

export interface Workout {
  id: number
  date: string // yyyy-mm-dd
  category: Category
  exercise: string
  side: Side
  body_weight: number | null
  sets: SetEntry[]
  note: string | null
}

export interface DailyLog {
  id: number
  date: string
  item: string
  note: string | null
}

export interface BodyMetric {
  id: number
  date: string
  weight: number | null
  body_fat_pct: number | null
  smm: number | null
}

export interface CycleTarget {
  item: string
  target: number
}

/** 每日紀錄在時間軸上的位置：日期＋當天第幾筆（0 起算，依建立順序） */
export interface LogKey {
  date: string
  seq: number
}

/**
 * Cycle 目標的一個版本（快照）。每一輪在「開始時」決定適用哪個版本，之後修改設定不會影響已開始的輪次。
 * from＝null：從第一筆紀錄起適用；否則適用於起點在 from 之後（inclusive 時含 from 本身）開始的輪次。
 */
export interface CycleVersion {
  from: LogKey | null
  inclusive: boolean
  targets: CycleTarget[]
}

export interface Settings {
  height_cm: number
  birth_date: string
  /** 最新的 Cycle 目標（設定頁編輯的內容） */
  cycle_targets: CycleTarget[]
  /** Cycle 目標的歷史版本；空陣列＝尚無版本紀錄，所有輪次都用 cycle_targets */
  cycle_versions: CycleVersion[]
  exercises: Record<Category, string[]>
  /** 單邊動作（左右分開記錄）的名稱 */
  unilateral: string[]
  /** 自重動作（有效負重＝體重＋kg，可記輔助／加重）；引體類別一律視為自重動作 */
  bodyweight: string[]
  /** 在訓練頁存檔時，各類別自動記到每日紀錄的項目 */
  category_items: Record<Category, string>
  /** 各動作的目標（目前重量、目標組數、目標次數） */
  targets: Record<string, ExerciseTarget>
  /** 每日飲食目標（只用於網頁顯示進度，不匯出、不受匯入影響）；沒有的鍵＝不設目標 */
  nutrition_targets: Partial<Record<GoalKey, number>>
}

export const DEFAULT_SETTINGS: Settings = {
  height_cm: 172,
  birth_date: '2002-08-02',
  cycle_targets: [
    { item: '腿', target: 2 },
    { item: '推', target: 1 },
    { item: '拉', target: 1 },
    { item: '背', target: 2 },
    { item: '核心', target: 2 },
    { item: 'HIIT', target: 1 },
    { item: '輔助引體', target: 3 },
    { item: '爬山', target: 1 },
  ],
  cycle_versions: [],
  exercises: {
    腿: ['高腳杯深蹲', '保加利亞分腿蹲', '槓鈴硬舉', '槓鈴臀橋', '小腿提踵'],
    推: ['臥推', '上斜臥推', '仰臥臂屈伸', '肩推', '側平舉', '啞鈴夾胸', '伏地挺身'],
    拉: ['槓鈴划船', '仰臥拉舉', '俯身飛鳥', '二頭彎舉', '反握彎舉', '腕彎舉', '反握腕彎舉'],
    引體: ['輔助反握引體', '輔助肩胛骨引體'],
    核心: ['捲腹', '抬腿', '俄羅斯轉體'],
  },
  unilateral: ['保加利亞分腿蹲'],
  bodyweight: [],
  category_items: { ...CATEGORY_TO_ITEM },
  targets: {},
  nutrition_targets: {},
}

// ---------- 飲食 ----------
export const MEALS = ['早餐', '午餐', '點心', '晚餐', '宵夜'] as const
export type Meal = (typeof MEALS)[number]
export const FOOD_SOURCES = ['標示', '官方', '估算'] as const
export type FoodSource = (typeof FOOD_SOURCES)[number]

/** 一列＝一餐中的一項食物（由 AI 寫入，app 只讀取）。營養素 null＝不知道（不是 0） */
export interface FoodLog {
  id: number
  date: string
  /** HH:MM（可能為 null） */
  time: string | null
  meal: Meal | null
  item: string
  amount: string | null
  kcal: number
  protein_g: number | null
  fat_g: number | null
  sat_fat_g: number | null
  carbs_g: number | null
  sugar_g: number | null
  fiber_g: number | null
  sodium_mg: number | null
  /** 其他營養素，例如 {"cholesterol_mg": 150, "calcium_mg": 200} */
  extra: Record<string, number | string>
  source: FoodSource | null
  note: string | null
}

/** 未紀錄餐次：某天某餐有吃但沒有記錄（meal 為 null＝不確定哪一餐）。該日合計不完整 */
export interface FoodGap {
  id: number
  date: string
  meal: Meal | null
  note: string | null
}

export const NUTRIENTS = [
  { key: 'protein_g', label: '蛋白質', unit: 'g' },
  { key: 'fat_g', label: '脂肪', unit: 'g' },
  { key: 'sat_fat_g', label: '飽和脂肪', unit: 'g' },
  { key: 'carbs_g', label: '碳水', unit: 'g' },
  { key: 'sugar_g', label: '糖', unit: 'g' },
  { key: 'fiber_g', label: '膳食纖維', unit: 'g' },
  { key: 'sodium_mg', label: '鈉', unit: 'mg' },
] as const
export type NutrientKey = (typeof NUTRIENTS)[number]['key']

export type GoalKey = 'kcal' | NutrientKey
/** 目標的性質：min＝至少；near＝接近（±10%）；max＝上限 */
export type GoalKind = 'min' | 'near' | 'max'
export const NUTRITION_GOALS: { key: GoalKey; label: string; unit: string; kind: GoalKind }[] = [
  { key: 'kcal', label: '熱量', unit: 'kcal', kind: 'near' },
  { key: 'protein_g', label: '蛋白質', unit: 'g', kind: 'min' },
  { key: 'fat_g', label: '脂肪', unit: 'g', kind: 'near' },
  { key: 'carbs_g', label: '碳水', unit: 'g', kind: 'near' },
  { key: 'fiber_g', label: '膳食纖維', unit: 'g', kind: 'min' },
  { key: 'sugar_g', label: '糖', unit: 'g', kind: 'max' },
  { key: 'sat_fat_g', label: '飽和脂肪', unit: 'g', kind: 'max' },
  { key: 'sodium_mg', label: '鈉', unit: 'mg', kind: 'max' },
]
