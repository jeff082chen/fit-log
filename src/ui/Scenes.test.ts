import { describe, expect, it } from 'vitest'
import { feelings, posesFor, warmups } from './Scenes'

describe('訓練場景', () => {
  const cases: [string, string[]][] = [
    ['腿', ['高腳杯深蹲', '槓鈴臀橋']],
    ['推', ['坐姿肩推', '伏地挺身']],
    ['拉', ['槓鈴划船', '俯身飛鳥']],
    ['引體', ['正面引體向上']],
    ['核心', ['俄羅斯轉體', '仰臥抬腿']],
    ['HIIT', ['站姿高抬腿', '登山者式']],
    ['爬山/跑步機', ['慢跑']],
  ]
  it.each(cases)('%s 的課表選擇與動作卡採用相同場景', (label, poses) => {
    expect(posesFor(label)).toEqual(poses)
    expect(posesFor('未知動作', label)).toEqual(poses)
    for (const pose of poses) expect(posesFor(pose, label)).toEqual([pose])
  })
  it.each(['抬腿', '高抬腿'])('%s 在核心與 HIIT 課表對應不同姿勢', (name) => {
    expect(posesFor(name, '核心')).toEqual(['仰臥抬腿'])
    expect(posesFor(name, 'HIIT')).toEqual(['站姿高抬腿'])
  })
  it('明確姿勢優先，HIIT 快速記錄可以換圖', () => {
    expect(posesFor('仰臥舉腿', 'HIIT')).toEqual(['仰臥抬腿'])
    expect(posesFor('站姿高抬腿', '核心')).toEqual(['站姿高抬腿'])
    expect(posesFor('HIIT', '有氧')).toEqual(['站姿高抬腿', '登山者式'])
  })
  it('精確動作優先，無對應類別則回到準備畫面', () => {
    expect(posesFor('肩推', '推')).toEqual(['坐姿肩推'])
    expect(posesFor('反握引體', '拉')).toEqual(['正面引體向上'])
    expect(posesFor('其他', '新課表')).toEqual(['綁馬尾'])
  })
  it('暖身與餐後選項', () => {
    expect(warmups).toEqual(['側身伸展', '低壓腿', '坐姿單腿前彎'])
    expect(feelings).toEqual(['還餓', '剛好', '吃撐'])
  })
})
