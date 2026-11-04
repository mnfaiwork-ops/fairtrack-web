import fairtrackIcon from '../assets/fairtrack.svg'

interface FairTrackLogoProps {
  size?: number
  className?: string
  showText?: boolean
  appLabel?: 'CS' | 'Lead' | null
  textColor?: string
  accentColor?: string
}

export function FairTrackLogo({
  size = 32,
  className = '',
  showText = true,
  appLabel = 'Lead',
  textColor = 'var(--color-text-primary)',
  accentColor = 'var(--color-primary)',
}: FairTrackLogoProps) {
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <img
        src={fairtrackIcon}
        alt="FairTrack"
        width={size}
        height={size}
        style={{ flexShrink: 0 }}
      />
      {showText && (
        <div className="flex flex-col leading-tight">
          <span style={{
            fontSize: '16px',
            fontWeight: 700,
            color: textColor,
            letterSpacing: '-0.02em',
          }}>
            FairTrack
            <span style={{ color: accentColor, marginLeft: '4px' }}>
              {appLabel}
            </span>
          </span>
        </div>
      )}
    </div>
  )
}
