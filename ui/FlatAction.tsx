import type { ButtonHTMLAttributes } from 'react'
import type { LucideIcon } from 'lucide-react'

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  icon: LucideIcon
  label: string
}

export function FlatAction({ icon: Icon, label, className = '', title, ...button }: Props) {
  return (
    <button
      type="button"
      className={('flatAction ' + className).trim()}
      title={title || label}
      aria-label={label}
      {...button}
    >
      <Icon size={17} aria-hidden="true" />
    </button>
  )
}
