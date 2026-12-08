import { FileText, Link2, Paperclip, type LucideIcon } from 'lucide-react'
import type { DocKind, DocType } from '../../../shared/documents'

export const KIND_ICON: Record<DocKind, LucideIcon> = { NOTE: FileText, FILE: Paperclip, LINK: Link2 }

export const KIND_TINT: Record<DocKind, string> = {
  NOTE: 'bg-indigo-500/10 text-indigo-300',
  FILE: 'bg-amber-500/10 text-amber-300',
  LINK: 'bg-sky-500/10 text-sky-300'
}

export const DOC_TYPE_STYLE: Record<DocType, string> = {
  SPEC: 'bg-violet-500/10 text-violet-300 ring-violet-500/20',
  TECH: 'bg-sky-500/10 text-sky-300 ring-sky-500/20',
  IDEA: 'bg-amber-500/10 text-amber-300 ring-amber-500/20',
  SCRIPT: 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/20',
  DEVNOTES: 'bg-indigo-500/10 text-indigo-300 ring-indigo-500/20',
  LINKS: 'bg-cyan-500/10 text-cyan-300 ring-cyan-500/20',
  OTHER: 'bg-zinc-500/10 text-zinc-300 ring-zinc-500/20'
}
