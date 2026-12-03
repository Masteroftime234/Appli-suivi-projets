import { btnDanger, btnGhost, btnPrimary } from './styles'
import Modal from './Modal'

interface Props {
  title: string
  message: string
  confirmLabel: string
  danger?: boolean
  busy?: boolean
  error?: string | null
  onConfirm: () => void
  onCancel: () => void
}

export default function ConfirmDialog({ title, message, confirmLabel, danger = false, busy = false, error, onConfirm, onCancel }: Props) {
  return (
    <Modal title={title} onClose={onCancel} width="max-w-md">
      <p className="text-sm leading-relaxed text-zinc-300">{message}</p>
      {error && <p className="mt-3 rounded-md bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button className={btnGhost} onClick={onCancel} disabled={busy}>Annuler</button>
        <button className={danger ? btnDanger : btnPrimary} onClick={onConfirm} disabled={busy}>
          {busy ? 'Patiente…' : confirmLabel}
        </button>
      </div>
    </Modal>
  )
}
