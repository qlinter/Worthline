import { tx } from './i18n'
import type { ReactElement } from 'react'
import { errorText } from './api'
import { desktop } from './desktop'
import { Dialog, useBook } from './shared'
import type { Auth, Modal } from './types'
import { BookManager } from './BookManager'
import { AccountDetail } from './Accounts'
import { DeletedAccount, EditAccount } from './AccountEditor'
import { PaymentEdit } from './Payments'
import { SpecialEditor } from './SpecialEditor'
import { Categories } from './AccountOptions'
import { EventEdit } from './Activity'
import { SnapshotDialog } from './Review'
import { Override } from './Markets'
import { Backup, Restore } from './DataCenter'
import { ImportDialog, BatchDetail } from './ImportSheet'
import { ExportDialog } from './ExportDialog'

type Props = {
  modal: Modal
  launcher: boolean
  exit: () => Promise<void>
  auth: (a: Auth) => Promise<void>
}

export function AppDialogs({ modal, launcher, exit, auth }: Props): ReactElement {
  const { state, open, msg, reload, busy, lockUser } = useBook()
  switch (modal.type) {
    case 'categories':
      return <Categories selected={modal.selected} />
    case 'position':
      return (
        <EditAccount
          key={modal.id}
          id={modal.id}
          category={modal.category}
          fallback={modal.line}
          focus={modal.focus}
        />
      )
    case 'detail':
      return state.positions.some((p) => p.id === modal.id) ? (
        <AccountDetail id={modal.id} holding={modal.holding} />
      ) : (
        <DeletedAccount />
      )
    case 'event':
      return <EventEdit entry={modal.entry} seed={modal.seed} />
    case 'payment':
      return <PaymentEdit key={modal.plan?.id} plan={modal.plan} cancel={modal.cancel} />
    case 'books':
      return <BookManager />
    case 'special':
      return <SpecialEditor id={modal.id} />
    case 'price':
      return <Override symbol={modal.symbol} date={modal.date} quote={modal.quote} />
    case 'snapshot':
      return <SnapshotDialog id={modal.id} />
    case 'import':
      return <ImportDialog />
    case 'export':
      return <ExportDialog id={modal.id} />
    case 'backup':
      return <Backup />
    case 'restore':
      return (
        <Restore
          close={() => open(null)}
          onAuth={auth}
          onVerified={reload}
          current={state.storage?.username}
        />
      )
    case 'batch':
      return <BatchDetail id={modal.id} />
    case 'lock':
      return (
        <Dialog
          title={launcher ? tx('锁定或退出') : state.demo ? tx('退出演示账本？') : tx('锁定当前账本？')}
        >
          <p>
            {state.demo
              ? tx('退出后清空演示内容，正式账本不受影响。')
              : launcher
                ? desktop
                  ? tx('锁定后可重新登录。关闭窗口将退出程序。')
                  : tx('关闭最后一个账本页面会自动退出。')
                : tx('再次进入需要用户名和密码。')}
          </p>
          <div className="actions">
            <button className="btn" disabled={busy} onClick={() => open(null)}>
              {tx('取消')}
            </button>
            {launcher && (
              <button
                type="button"
                disabled={busy}
                className="btn dangerText"
                onClick={() =>
                  void exit().catch((e) => {
                    open(null)
                    msg(errorText(e), true)
                  })
                }
              >
                {tx('退出程序')}
              </button>
            )}
            <button className="btn primary" disabled={busy} onClick={lockUser}>
              {state.demo ? tx('退出演示') : tx('确认锁定')}
            </button>
          </div>
        </Dialog>
      )
  }
}
