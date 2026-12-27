import { tx } from './i18n'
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
  const title = props.budget
    ? tx('导出{0}预算与消费', props.name)
    : props.id
      ? tx('导出确认版本')
      : tx('导出当前估值')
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
          const file = props.budget ? tx('预算与消费文件') : tx('文件')
          msg(desktop ? tx('{0}已保存', file) : tx('{0}已生成', file))
        })}
      >
        {!props.budget && (
          <Tabs items={{ xlsx: 'Excel 工作簿', csv: 'CSV 持仓表' }} value={format} onChange={setFormat} />
        )}
        <label className="check">
          <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} />
          {props.budget ? tx('导出完整金额和备注') : tx('导出完整金额、账户名称和备注')}
        </label>
        {full && <Note warn>{tx('完整导出为明文，请妥善保管。')}</Note>}
        {task.alert}
        <Actions label={full ? tx('确认完整导出') : tx('脱敏导出')} disabled={task.pending} cancel={close} />
      </form>
    </Dialog>
  )
}
