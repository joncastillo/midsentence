import * as echarts from 'echarts/core'
import { LineChart, ScatterChart } from 'echarts/charts'
import { GridComponent, LegendComponent, MarkAreaComponent, MarkLineComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { useEffect, useRef } from 'react'
import type { HistoryRow, Offer } from '../api'

echarts.use([ScatterChart, LineChart, GridComponent, TooltipComponent, LegendComponent, MarkLineComponent, MarkAreaComponent, CanvasRenderer])

const C = { ok: '#6fcf97', out: '#5e5e5e', sel: '#ffffff', axis: '#8c8c8c', grid: 'rgba(255,255,255,0.09)', limit: '#ff8a80' }
const axisStyle = {
  axisLine: { lineStyle: { color: C.grid } },
  axisLabel: { color: C.axis },
  splitLine: { lineStyle: { color: C.grid } },
  nameTextStyle: { color: C.axis },
}

function useChart(option: echarts.EChartsCoreOption, onClick?: (key: string) => void) {
  const ref = useRef<HTMLDivElement>(null)
  const chart = useRef<echarts.ECharts | null>(null)
  useEffect(() => {
    const c = echarts.init(ref.current!)
    chart.current = c
    const ro = new ResizeObserver(() => c.resize())
    ro.observe(ref.current!)
    return () => {
      ro.disconnect()
      c.dispose()
    }
  }, [])
  useEffect(() => {
    chart.current?.setOption(option, true)
  }, [option])
  useEffect(() => {
    const c = chart.current
    if (!c || !onClick) return
    const h = (p: unknown) => {
      const id = (p as { data?: { offer?: Offer } }).data?.offer?.key
      if (id != null) onClick(id)
    }
    c.on('click', h)
    return () => {
      c.off('click', h)
    }
  }, [onClick])
  return ref
}

export function OfferChart(props: {
  offers: Offer[]
  maxRate: number
  maxBid: number
  minDown: number
  selected: string | null
  onSelect: (key: string) => void
}) {
  const { offers, maxRate, maxBid, minDown, selected, onSelect } = props
  const point = (o: Offer) => ({
    value: [o.rate, Math.max(o.inet_down ?? 1, 1)],
    offer: o,
    symbolSize: 6 + Math.max(0, o.reliability - 0.9) * 140,
    itemStyle: {
      color: o.key === selected ? C.sel : o.eligible ? C.ok : C.out,
      opacity: o.eligible || o.key === selected ? 0.95 : 0.45,
      borderColor: o.key === selected ? '#fff' : 'transparent',
      borderWidth: 2,
    },
  })
  const xMax = Math.ceil(Math.max(maxRate * 1.6, ...offers.map((o) => o.rate)) * 1.02 * 10) / 10
  const option: echarts.EChartsCoreOption = {
    animationDuration: 300,
    grid: { left: 64, right: 24, top: 58, bottom: 78 },
    legend: { bottom: 0, left: 'center', textStyle: { color: C.axis }, itemStyle: { color: C.axis } }, // below the plot: at the top it covered the axis title on a phone
    tooltip: {
      backgroundColor: 'rgba(10,10,10,0.97)',
      borderColor: C.grid,
      textStyle: { color: '#e8eaee', fontSize: 12 },
      formatter: (p: { data: { offer: Offer } }) => {
        const o = p.data.offer
        const why = o.eligible ? 'Within all limits' : 'Excluded by: ' + o.rejections.map((r) => r.limit).join(', ')
        return [
          `<b>${o.gpu_name}</b> · ${o.geolocation ?? '?'}`,
          `$${o.rate.toFixed(3)}/h ${o.type === 'interruptible' ? '(min bid)' : ''} · est. session $${o.est_session_cost.toFixed(2)}`,
          `Down ${Math.round(o.inet_down ?? 0)} Mb/s · reliability ${(o.reliability * 100).toFixed(1)}%`,
          `Download $${o.inet_down_cost?.toFixed(4) ?? '?'}/GB · upload $${o.inet_up_cost?.toFixed(4) ?? '?'}/GB · storage $${o.storage_cost?.toFixed(3) ?? '?'}/GB/mo`,
          `CUDA ${o.cuda_max_good}`,
          `${o.verification}`,
          `<span style="color:${o.eligible ? C.ok : C.limit}">${why}</span>`,
        ].join('<br>')
      },
    },
    xAxis: { type: 'value', name: 'USD per hour', nameLocation: 'middle', nameGap: 30, min: 0, max: xMax, ...axisStyle },
    yAxis: { type: 'log', name: 'Host-reported download, Mb/s', min: 10, ...axisStyle },
    series: [
      {
        name: 'On demand',
        type: 'scatter',
        symbol: 'circle',
        data: offers.filter((o) => o.type === 'on_demand').map(point),
        markLine: {
          silent: true,
          symbol: 'none',
          lineStyle: { color: C.limit, type: 'dashed' },
          label: { color: C.limit, fontSize: 11 },
          data: [
            { xAxis: maxRate, label: { formatter: `max $${maxRate}/h` } },
            { xAxis: maxBid, label: { formatter: `max bid $${maxBid}`, position: 'end', distance: 18 }, lineStyle: { opacity: 0.5 } },
            { yAxis: minDown, label: { formatter: `min ${minDown} Mb/s`, position: 'insideStartTop' } },
          ],
        },
        markArea: {
          silent: true,
          itemStyle: { color: 'rgba(255,143,143,0.05)' },
          data: [
            [{ xAxis: maxRate }, { xAxis: xMax }],
            [{ yAxis: 10 }, { yAxis: minDown }],
          ],
        },
      },
      { name: 'Interruptible', type: 'scatter', symbol: 'diamond', data: offers.filter((o) => o.type === 'interruptible').map(point) },
    ],
  }
  const ref = useChart(option, onSelect)
  return <div ref={ref} className="chart" role="img" aria-label="Offers: price against download speed" />
}

export function HistoryChart({ rows }: { rows: HistoryRow[] }) {
  const groups = new Map<string, [string, number][]>()
  for (const r of rows) {
    if (r.offer_type !== 'on_demand') continue
    const g = groups.get(r.gpu_name) ?? []
    g.push([r.fetched_at, r.min_rate])
    groups.set(r.gpu_name, g)
  }
  const palette = ['#ffffff', '#8c8c8c', '#6fcf97', '#c9b27a', '#ff8a80', '#7fb4c9', '#b9a0d6', '#d6d6d6']
  const option: echarts.EChartsCoreOption = {
    // The legend sits under the plot and scrolls sideways when there are many GPU types; on top it wrapped over the
    // axis title and the lines.
    grid: { left: 52, right: 16, top: 14, bottom: 64 },
    legend: { type: 'scroll', bottom: 4, left: 8, right: 8, itemWidth: 14, itemHeight: 8, textStyle: { color: C.axis, fontSize: 12 }, pageIconColor: C.axis, pageTextStyle: { color: C.axis } },
    tooltip: { trigger: 'axis', backgroundColor: 'rgba(10,10,10,0.97)', borderColor: C.grid, textStyle: { color: '#e8eaee', fontSize: 12 } },
    xAxis: { type: 'time', ...axisStyle },
    yAxis: { type: 'value', scale: true, ...axisStyle, axisLabel: { color: C.axis, formatter: (v: number) => `$${v.toFixed(2)}` } },
    series: [...groups.entries()].map(([name, data], i) => ({
      name,
      type: 'line',
      data,
      showSymbol: data.length < 30,
      lineStyle: { width: 2, color: palette[i % palette.length] },
      itemStyle: { color: palette[i % palette.length] },
    })),
  }
  const ref = useChart(option)
  return <div ref={ref} className="chart small" role="img" aria-label="Cheapest price over time" />
}
