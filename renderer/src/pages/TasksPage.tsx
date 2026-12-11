import TaskBoard from '../components/TaskBoard'

export default function TasksPage() {
  return (
    <div>
      <h1 className="text-xl font-semibold">Tâches</h1>
      <p className="mb-6 mt-1 text-sm text-zinc-500">Toutes les tâches de tous tes projets.</p>
      <TaskBoard />
    </div>
  )
}
