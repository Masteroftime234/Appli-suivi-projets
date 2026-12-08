import type { ProjectDTO } from '../../../shared/projects'

type Props = { project: Pick<ProjectDTO, 'name' | 'icon' | 'color' | 'image'>; size?: number }

export default function ProjectAvatar({ project, size = 40 }: Props) {
  const box = { width: size, height: size }
  if (project.image) {
    return <img src={project.image} alt="" style={box} className="shrink-0 rounded-lg object-cover" />
  }
  return (
    <div
      style={{ ...box, backgroundColor: project.color + '26', color: project.color, fontSize: size * 0.45 }}
      className="flex shrink-0 items-center justify-center rounded-lg font-semibold"
    >
      {project.icon || project.name.trim().charAt(0).toUpperCase()}
    </div>
  )
}
