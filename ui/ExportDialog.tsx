import { useState } from 'react'
import { download } from './api'
import { desktop } from './desktop'
import { Actions, Dialog, Note, Tabs, useBook, useTask } from './shared'

type ExportProps =
  { budget: true; section: string; name: string; close: () => void } | { budget?: false; id?: string }

export function ExportDialog(props: ExportProps) {
  const { scope, open, msg } = useBook()
  const task = useTask()
  const [format, setFormat] = useState('xlsx')
  const [full, setFull] = useState(false)
  const close = props.budget ? props.close : () => open(null)
  const title = props.budget ? '导出' + props.name + '预算与消费' : props.id ? '导出确认版本' : '导出当前估值'
  return (
    <Dialog title={title} close={close}>
      <form
        className="stack"
        onSubmit={task.submit(async () => {
          const saved = props.budget
            ? await download('card-budget/export', { full, section: props.section })
            : await download('export', { format, full, scope, snapshot: props.id })
          if (!saved) return
          close()
          msg((props.budget ? '预算与消费文件' : '文件') + (desktop ? '已保存' : '已生成'))
        })}
      >
        {!props.budget && (
          <Tabs items={{ xlsx: 'Excel 工作簿', csv: 'CSV 持仓表' }} value={format} onChange={setFormat} />
        )}
        <label className="check">
          <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} />
          {props.budget ? '导出完整金额和备注' : '导出完整金额、账户名称和备注'}
        </label>
        {full && <Note warn>完整导出为明文，请妥善保管。</Note>}
        {task.alert}
        <Actions label={full ? '确认完整导出' : '脱敏导出'} disabled={task.pending} cancel={close} />
      </form>
    </Dialog>
  )
}
