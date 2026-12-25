import { cash, axisAmount } from './amounts'
import { useEffect, useRef } from 'react'
import * as echarts from 'echarts/core'
import { LineChart, PieChart } from 'echarts/charts'
import { TooltipComponent, GridComponent } from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'
import { shortDate } from './shared'
import { useDark } from './Theme'
echarts.use([LineChart, PieChart, GridComponent, TooltipComponent, SVGRenderer])
const palette = ['#255ddd', '#65b4ed', '#e9ac54', '#637eb7', '#9a84ef', '#d88185', '#47b7ab', '#879bb4']
export function sliceColor(index: number) {
  return palette[index] ?? 'hsl(' + ((index * 137.508) % 360) + ', 52%, 54%)'
}
type Slice = { name: string; value: number }
export type Point = { date: string; value: number; current?: boolean; id?: string; estimated?: boolean }
export function Draw({
  option,
  label,
  select,
}: {
  option: echarts.EChartsCoreOption
  label: string
  select?: (i: number) => void
}) {
  const dark = useDark()
  const el = useRef<HTMLDivElement>(null)
  const chart = useRef<echarts.ECharts | null>(null)
  const handler = useRef(select)
  handler.current = select
  useEffect(() => {
    if (!el.current) return
    const c = echarts.init(el.current, undefined, { renderer: 'svg' })
    chart.current = c
    c.on('click', (e) => {
      if (typeof e.dataIndex === 'number') handler.current?.(e.dataIndex)
    })
    const ro = new ResizeObserver(() => {
      if (!c.isDisposed()) c.resize()
    })
    ro.observe(el.current)
    return () => {
      ro.disconnect()
      c.dispose()
      chart.current = null
    }
  }, [])
  useEffect(() => {
    if (!el.current) return
    const style = getComputedStyle(el.current)
    chart.current?.setOption(
      {
        ...option,
        textStyle: { fontFamily: style.fontFamily },
        tooltip: {
          ...(option.tooltip as object),
          backgroundColor: dark ? '#182641' : '#fff',
          borderColor: dark ? '#3c5070' : '#dee6f2',
          textStyle: { fontFamily: style.fontFamily, color: dark ? '#e7efff' : '#142746' },
        },
      },
      true,
    )
  }, [option, dark])
  return <div className="drawing" ref={el} role="img" aria-label={label} />
}
export function Donut({ data, dimension }: { data: Slice[]; dimension: string }) {
  const rows = data.map((d, i) => ({ ...d, itemStyle: { color: sliceColor(i) } }))
  return (
    <Draw
      label={'资产' + dimension + '占比'}
      option={{
        animation: false,
        tooltip: {
          trigger: 'item',
          confine: true,
          renderMode: 'richText',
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
export function Trend({ points, onSelect }: { points: Point[]; onSelect?: (p: Point) => void }) {
  const dark = useDark()
  const fg = dark ? '#a7b8d4' : '#566781',
    line = dark ? '#84adff' : '#255ddd'
  const dates = points.map((p) => p.date)
  const array: (Point | null)[] = [],
    labels: string[] = []
  points.forEach((p, i) => {
    if (i && !p.estimated && !points[i - 1].estimated) {
      const count = (s: string) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7))
      if (count(p.date) - count(points[i - 1].date) > 1) {
        array.push(null)
        labels.push('缺失月份')
      }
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
    animation: false,
    grid: { left: 3, right: 21, bottom: 4, top: 12, containLabel: true },
    tooltip: {
      trigger: 'axis',
      confine: true,
      renderMode: 'richText',
      formatter: (items: { dataIndex: number }[]) => {
        const p = array[items[0]?.dataIndex]
        return p
          ? p.date +
              '  ' +
              (p.current ? '当前估值' : p.estimated ? '日终估算' : '已确认') +
              '\n' +
              cash(p.value)
          : '未对账'
      },
    },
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
        formatter: (s: string, i: number) => (array[i]?.current ? '今天' : array[i] ? shortDate(s) : '···'),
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
    series: [
      {
        ...base,
        data: array.map((p) => (p && !p.current && !p.estimated ? p.value : null)),
        symbolSize: dates.length > 60 ? 3 : 7,
        areaStyle: {
          color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: 'rgba(56,119,255,.23)' },
            { offset: 1, color: 'rgba(105,158,255,0)' },
          ]),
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
      label="净资产变化趋势"
      select={(i) => {
        if (array[i]) onSelect?.(array[i]!)
      }}
    />
  )
}
