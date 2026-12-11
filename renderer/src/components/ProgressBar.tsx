export default function ProgressBar({ value, className = '' }: { value: number; className?: string }) {
  return (
    <div
      role="progressbar"
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={100}
      className={`h-1.5 w-full overflow-hidden rounded-full bg-zinc-800 ${className}`}
    >
      <div
        className={`h-full rounded-full transition-all duration-500 ${value >= 100 ? 'bg-emerald-500' : 'bg-indigo-500'}`}
        style={{ width: `${value}%` }}
      />
    </div>
  )
}
