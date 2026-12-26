import { useEffect, useRef } from 'react'
import * as echarts from 'echarts/core'
import { LineChart, PieChart } from 'echarts/charts'
import { TooltipComponent, GridComponent } from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'
import { useDark } from './Theme'

echarts.use([LineChart, PieChart, GridComponent, TooltipComponent, SVGRenderer])

export default function ChartCanvas({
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
        animation: false,
        ...option,
        textStyle: { fontFamily: style.fontFamily },
        tooltip: {
          confine: true,
          renderMode: 'richText',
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
