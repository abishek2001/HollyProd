import { forwardRef } from 'react';

export type OrbState = 'idle' | 'listening' | 'speaking';

interface Props {
  state?: OrbState;
  /** Diameter in px. Default 64. */
  size?: number;
  onClick?: () => void;
  className?: string;
}

/**
 * SiriOrb — a hollow cyan-tinted ring that breathes.
 *
 * Single element: a thin circle with a soft inner wash and outer
 * glow, sized entirely from the `size` prop. When listening or
 * speaking, two pulse rings emanate outward. All state-driven
 * animation lives in `globals.css` under `.siri-orb`.
 */
const SiriOrb = forwardRef<HTMLButtonElement, Props>(function SiriOrb(
  { state = 'idle', size = 64, onClick, className = '' },
  ref,
) {
  const stateClass =
    state === 'listening' ? 'is-listening' :
    state === 'speaking'  ? 'is-speaking'  :
                            'is-idle';
  const active = state !== 'idle';

  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      style={{ width: size, height: size }}
      className={`siri-orb ${stateClass} ${className}`}
      aria-label={
        state === 'listening' ? 'Listening — tap to stop' :
        state === 'speaking'  ? 'Speaking'                :
                                'Tap to speak'
      }
      title={
        state === 'listening' ? 'Listening — tap to stop'         :
        state === 'speaking'  ? 'Director copilot is speaking'    :
                                'Tap to speak to the director copilot'
      }
    >
      {active && <span className="siri-orb__pulse" aria-hidden />}
      {active && <span className="siri-orb__pulse p2" aria-hidden />}
      <span className="siri-orb__ring" aria-hidden />
    </button>
  );
});

export default SiriOrb;
