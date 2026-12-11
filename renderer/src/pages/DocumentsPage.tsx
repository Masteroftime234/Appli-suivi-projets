import DocumentsWorkspace from '../components/DocumentsWorkspace'

export default function DocumentsPage({ focusId }: { focusId?: string }) {
  return (
    <div>
      <h1 className="text-xl font-semibold">Documents et notes</h1>
      <p className="mb-6 mt-1 text-sm text-zinc-500">Notes, fichiers et liens de tous tes projets, rangés dans des dossiers.</p>
      <DocumentsWorkspace focusId={focusId} />
    </div>
  )
}
