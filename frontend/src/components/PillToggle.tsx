export default function PillToggle<T extends string>({ value, onChange, options, height }: {
  value: T
  onChange: (v: T) => void
  options: { value: T, label: string }[]
  height?: number
}) {
  return (
    <div style={{ display: 'inline-flex', border: '1px solid var(--color-border)', borderRadius: 9, overflow: 'hidden' }}>
      {options.map(o => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          style={{
            border: 'none', cursor: 'pointer', fontFamily: 'inherit', padding: '7px 12px', fontSize: 12, fontWeight: 600, height, whiteSpace: 'nowrap',
            background: value === o.value ? 'var(--color-primary)' : 'transparent',
            color: value === o.value ? '#fff' : 'var(--color-text-secondary)',
          }}
        >{o.label}</button>
      ))}
    </div>
  )
}
