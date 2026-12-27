import { tx } from './i18n'
import { cash, axisAmount } from './amounts'
import { lazy, Suspense, type ComponentProps } from 'react'
import { monthNumber, type Point } from './reports'
import { shortDate } from './shared'
import { useDark } from './Theme'
const ChartCanvas = lazy(() => import('./ChartCanvas'))
const palette = ['#255ddd', '#65b4ed', '#e9ac54', '#637eb7', '#9a84ef', '#d88185', '#47b7ab', '#879bb4']
export function sliceColor(index: number) {
  return palette[index] ?? 'hsl(' + ((index * 137.508) % 360) + ', 52%, 54%)'
}
type Slice = { name: string; value: number }
export function Draw(props: ComponentProps<typeof ChartCanvas>) {
  return (
    <Suspense fallback={<div className="drawing" aria-busy="true" />}>
      <ChartCanvas {...props} />
    </Suspense>
  )
}
export function Donut({ data, dimension }: { data: Slice[]; dimension: string }) {
  const rows = data.map((d, i) => ({ ...d, itemStyle: { color: sliceColor(i) } }))
  return (
    <Draw
      label={tx('资产{0}占比', dimension)}
      option={{
        tooltip: {
          trigger: 'item',
          valueFormatter: (v: number) => cash(v),
        },
        series: [
          {
            type: 'pie',
            radius: ['70%', '94%'],
            startAngle: 90,
            padAngle: 1.6,
            data: rows,
            label: { show: false },
            emphasis: { scaleSize: 2 },
          },
        ],
      }}
    />
  )
}
export function trendAxes(labels: string[], dark: boolean, formatter?: (s: string, i: number) => string) {
  const fg = dark ? '#a7b8d4' : '#566781'
  return {
    xAxis: {
      type: 'category',
      data: labels,
      boundaryGap: false,
      axisTick: { show: false },
      axisLine: { show: false },
      axisLabel: {
        color: fg,
        margin: 14,
        fontSize: 12,
        hideOverlap: true,
        formatter,
      },
    },
    yAxis: {
      type: 'value',
      scale: true,
      splitNumber: 3,
      minInterval: 0.01,
      splitLine: { lineStyle: { color: dark ? '#2b3c58' : '#dee6f2', type: 'dashed' } },
      axisLabel: {
        color: fg,
        fontSize: 12,
        formatter: axisAmount,
      },
    },
  }
}

export function Trend({ points, onSelect }: { points: Point[]; onSelect?: (p: Point) => void }) {
  const dark = useDark()
  const line = dark ? '#84adff' : '#255ddd'
  const array: (Point | null)[] = [],
    labels: string[] = []
  points.forEach((p, i) => {
    const prev = points[i - 1]
    const gap =
      prev &&
      (p.estimated || prev.estimated
        ? Date.parse(p.date) - Date.parse(prev.date) > 86400000
        : monthNumber(p.date) - monthNumber(prev.date) > 1)
    if (p.changed || gap) {
      array.push(null)
      labels.push(p.changed ? tx('合并范围不同或未知') : tx('缺失月份'))
    }
    labels.push(p.date)
    array.push(p)
  })
  const base = {
    type: 'line',
    smooth: false,
    connectNulls: false,
    symbol: 'circle',
    clip: false,
    lineStyle: { width: 2.5, color: line },
    itemStyle: { color: line, borderWidth: 1.5, borderColor: dark ? '#121c2e' : '#fff' },
  }
  const option = {
    grid: { left: 3, right: 21, bottom: 4, top: 12, containLabel: true },
    tooltip: {
      trigger: 'axis',
      formatter: (items: { dataIndex: number }[]) => {
        const p = array[items[0]?.dataIndex]
        return p
          ? p.date +
              '  ' +
              (p.current ? tx('当前估值') : p.estimated ? tx('日终估算') : tx('已确认')) +
              '\n' +
              cash(p.value)
          : tx('未对账')
      },
    },
    ...trendAxes(labels, dark, (s, i) => (array[i]?.current ? tx('今天') : array[i] ? shortDate(s) : '···')),
    series: [
      {
        ...base,
        data: array.map((p) => (p && !p.current && !p.estimated ? p.value : null)),
        symbolSize: points.length > 60 ? 3 : 7,
        areaStyle: {
          color: {
            type: 'linear',
            x: 0,
            y: 0,
            x2: 0,
            y2: 1,
            colorStops: [
              { offset: 0, color: 'rgba(56,119,255,.23)' },
              { offset: 1, color: 'rgba(105,158,255,0)' },
            ],
          },
        },
      },
      {
        ...base,
        symbolSize: 6,
        lineStyle: { width: 2, type: 'dashed', color: '#719bfc' },
        data: array.map((p, i) =>
          p &&
          (p.estimated ||
            p.current ||
            array[i + 1]?.current ||
            array[i + 1]?.estimated ||
            array[i - 1]?.estimated)
            ? {
                value: p.value,
                symbolSize: p.current ? 11 : 6,
                itemStyle: p.current
                  ? { color: line, borderColor: dark ? '#28487f' : '#e3edff', borderWidth: 3 }
                  : undefined,
              }
            : null,
        ),
      },
    ],
  }
  return (
    <Draw
      option={option}
      label={tx('净资产变化趋势')}
      select={(i) => {
        if (array[i]) onSelect?.(array[i]!)
      }}
    />
  )
}
