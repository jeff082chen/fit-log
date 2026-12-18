import { useState, useSyncExternalStore, type ReactNode } from 'react'

// Keep this synchronous: the login screen and a cold offline launch must honor "off" on the very first render.
const key = 'fitlog.scenes'
let volatile: boolean | undefined
const readScenes = () => {
  try {
    return volatile ?? localStorage.getItem(key) !== 'off'
  } catch {
    return volatile ?? true
  }
}
function subscribe(listener: () => void) {
  window.addEventListener('storage', listener)
  window.addEventListener('fitlog:scenes', listener)
  return () => {
    window.removeEventListener('storage', listener)
    window.removeEventListener('fitlog:scenes', listener)
  }
}
export const useScenes = () => useSyncExternalStore(subscribe, readScenes)
export function SceneSwitch() {
  const on = useScenes()
  const toggle = () => {
    try {
      localStorage.setItem(key, on ? 'off' : 'on')
      volatile = undefined
    } catch {
      volatile = !on
    }
    window.dispatchEvent(new Event('fitlog:scenes'))
  }
  return (
    <button className="scene-switch" role="switch" aria-checked={on} aria-label="角色互動" onClick={toggle} type="button">
      角色互動　{on ? '開啟' : '關閉'}
      <i />
    </button>
  )
}

const panels = {
  deck: ['打招呼', '側身伸展', '低壓腿', '坐姿單腿前彎'],
  goblet: ['高腳杯深蹲'],
  press: [null, null, null, '伏地挺身'],
  pull: ['槓鈴划船', null, '正面引體向上', '俄羅斯轉體'],
  'leg-raise': ['仰臥抬腿'],
  track: ['站姿高抬腿', '登山者式', '慢跑', '綁馬尾'],
  life: ['量體重', '寫日誌', '收操', '喝水'],
  meal: ['吃飯', '還餓', null, '吃撐'],
  studio: ['槓鈴臀橋', '俯身飛鳥', '坐姿肩推', '剛好'],
} as const
export type Pose = NonNullable<(typeof panels)[keyof typeof panels][number]>
export const warmups = [panels.deck[1], panels.deck[2], panels.deck[3]]
export const feelings = [panels.meal[1], panels.studio[3], panels.meal[3]]
const illustrations = new Map<Pose, { sheet: string; index: number; single: boolean }>()
for (const [sheet, names] of Object.entries(panels)) {
  names.forEach((name, index) => name && illustrations.set(name, { sheet, index, single: names.length === 1 }))
}

export function posesFor(name: string, category = ''): Pose[] {
  for (const [pattern, pose] of [
    [/臀橋|臀推/, '槓鈴臀橋'],
    [/高腳杯/, '高腳杯深蹲'],
    [/肩推/, '坐姿肩推'],
    [/伏地挺身/, '伏地挺身'],
    [/俯身飛鳥/, '俯身飛鳥'],
    [/槓鈴划船/, '槓鈴划船'],
    [/俄羅斯轉體/, '俄羅斯轉體'],
    [/(仰臥|平躺|躺姿).*(抬腿|舉腿)|lying leg raises?/i, '仰臥抬腿'],
    [/(站姿|原地)高抬腿|高抬腿跑|high knees/i, '站姿高抬腿'],
    [/引體/, '正面引體向上'],
    [/登山者/, '登山者式'],
    [/慢跑|爬山|跑步/, '慢跑'],
  ] as const)
    if (pattern.test(name)) return [pose]
  const interval = /HIIT|間歇/i.test(name) || /HIIT|間歇/i.test(category)
  // 舊核心課表的「抬腿／高抬腿」指仰臥抬腿，HIIT 同名動作則為站姿。
  if (/高抬腿|^(抬腿|舉腿)$/.test(name.trim())) return [interval ? '站姿高抬腿' : '仰臥抬腿']
  const label = category || name
  if (/引體/.test(label)) return ['正面引體向上']
  if (interval) return ['站姿高抬腿', '登山者式']
  if (/跑|爬山/.test(label)) return ['慢跑']
  if (/腿|下肢/.test(label)) return ['高腳杯深蹲', '槓鈴臀橋']
  if (/推/.test(label)) return ['坐姿肩推', '伏地挺身']
  if (/拉/.test(label)) return ['槓鈴划船', '俯身飛鳥']
  if (/核心/.test(label)) return ['俄羅斯轉體', '仰臥抬腿']
  return ['綁馬尾']
}

export function Scene({ pose, children, className = '' }: { pose: Pose; children?: ReactNode; className?: string }) {
  const enabled = useScenes()
  const panel = illustrations.get(pose)!
  if (!enabled) return null
  return (
    <div className={'scene ' + className} data-pose={pose}>
      <div
        key={pose}
        className="scene-art"
        role="img"
        aria-label={pose}
        style={{
          backgroundImage: 'url(' + import.meta.env.BASE_URL + 'coast/' + panel.sheet + '.webp)',
          backgroundSize: panel.single ? '100% 100%' : undefined,
          backgroundPosition: (panel.index % 2 ? '100%' : '0') + ' ' + (panel.index > 1 ? '100%' : '0'),
        }}
      />
      {children}
    </div>
  )
}

export function TrainingScene({ poses, category }: { poses: Pose[]; category?: string }) {
  const [i, setI] = useState(0)
  const pose = poses[i % poses.length]
  return (
    <Scene pose={pose} className="practice-scene">
      {poses.length > 1 && (
        <button className="scene-next" type="button" onClick={() => setI(i + 1)} aria-label={'切換插畫，目前為' + pose}>
          {category ? category + ' · 換圖' : pose}　›
        </button>
      )}
    </Scene>
  )
}

export function Wordmark() {
  return (
    <span className="wordmark">
      <i aria-hidden />
      Fit Log
    </span>
  )
}
