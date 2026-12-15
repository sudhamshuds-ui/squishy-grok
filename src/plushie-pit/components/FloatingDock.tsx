import { memo } from 'react';
import NumberFlow from '@number-flow/react';
import clsx from 'clsx';

interface FloatingDockProps {
  count: number;
  maxCount: number;
  autoFilling: boolean;
  darkMode: boolean;
  canGyro?: boolean;
  gyroEnabled?: boolean;
  canFullscreen?: boolean;
  isFullscreen?: boolean;
  onToggleAutoFill: () => void;
  onToggleDarkMode: () => void;
  onToggleGyro?: () => void;
  onToggleFullscreen?: () => void;
  onClear: () => void;
}

export const FloatingDock = memo(function FloatingDock({
  count,
  maxCount,
  autoFilling,
  darkMode,
  canGyro = false,
  gyroEnabled = false,
  canFullscreen = false,
  isFullscreen = false,
  onToggleAutoFill,
  onToggleDarkMode,
  onToggleGyro,
  onToggleFullscreen,
  onClear,
}: FloatingDockProps) {
  const isFull = count >= maxCount;
  const showAutoFill = !isFull;
  const showClear = count > 1 || autoFilling;
  const fillFraction = Math.min(1, count / Math.max(1, maxCount));

  return (
    <div className="plushie-dock-anchor">
      <nav
        id="plushie-floating-dock"
        className="plushie-dock"
        aria-label="Plushie sandbox controls"
      >
        {/* FILL / FULL Counter with NumberFlow rolling digits + blur-masked badge morph */}
        <div
          id="plushie-counter"
          className={clsx('plushie-counter', isFull && 'is-full')}
          aria-live="polite"
        >
          <span className="plushie-counter-badge">
            <span className="plushie-morph-stack">
              <span
                className={clsx('plushie-morph-item', !isFull && 'is-current')}
                aria-hidden={isFull}
              >
                FILL
              </span>
              <span
                className={clsx('plushie-morph-item', isFull && 'is-current')}
                aria-hidden={!isFull}
              >
                FULL
              </span>
            </span>
          </span>

          <span className="plushie-counter-nums">
            <NumberFlow
              value={count}
              format={{ minimumIntegerDigits: 2 }}
              willChange
            />
            <span className="plushie-counter-sep">/</span>
            <span>{new Intl.NumberFormat().format(maxCount)}</span>
          </span>

          <span className="plushie-counter-bar" aria-hidden="true">
            <span
              className="plushie-counter-bar-fill"
              style={{ transform: `scaleX(${fillFraction})` }}
            />
          </span>
        </div>

        <span className="plushie-dock-divider" aria-hidden="true" />

        {/* Contextual actions: Auto-Fill vanishes smoothly once FULL; Clear reveals once >1 bot */}
        <div className="plushie-dock-actions">
          <div
            className={clsx('plushie-dock-slot', showAutoFill && 'is-open')}
            aria-hidden={!showAutoFill}
          >
            <div className="plushie-dock-slot-inner">
              <button
                id="btn-auto-fill"
                type="button"
                className={clsx('plushie-dock-btn', autoFilling && 'is-active')}
                tabIndex={showAutoFill ? 0 : -1}
                disabled={!showAutoFill}
                onClick={onToggleAutoFill}
              >
                <span className="plushie-morph-stack">
                  <span
                    className={clsx('plushie-morph-item', !autoFilling && 'is-current')}
                    aria-hidden={autoFilling}
                  >
                    Auto-Fill
                  </span>
                  <span
                    className={clsx('plushie-morph-item', autoFilling && 'is-current')}
                    aria-hidden={!autoFilling}
                  >
                    Pause
                  </span>
                </span>
              </button>
            </div>
          </div>

          <div
            className={clsx('plushie-dock-slot', showClear && 'is-open')}
            aria-hidden={!showClear}
          >
            <div className="plushie-dock-slot-inner">
              <button
                id="btn-clear"
                type="button"
                className={clsx(
                  'plushie-dock-btn',
                  !isFull && 'plushie-dock-btn-subtle',
                )}
                tabIndex={showClear ? 0 : -1}
                disabled={!showClear}
                onClick={onClear}
              >
                Clear
              </button>
            </div>
          </div>
        </div>

        <span className="plushie-dock-divider" aria-hidden="true" />

        {/* Dark / Light Mode Toggle with rotational blur-masked icon morph */}
        <button
          id="btn-toggle-theme"
          type="button"
          className="plushie-dock-btn plushie-dock-btn-icon"
          onClick={onToggleDarkMode}
          aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
          aria-pressed={darkMode}
        >
          <span className="plushie-morph-stack" aria-hidden="true">
            <span
              className={clsx(
                'plushie-morph-item',
                'plushie-morph-icon',
                !darkMode && 'is-current',
              )}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                <path
                  d="M12.9 10.2A5.5 5.5 0 0 1 5.8 3.1a5.5 5.5 0 1 0 7.1 7.1Z"
                  stroke="currentColor"
                  strokeWidth="1.45"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <span
              className={clsx(
                'plushie-morph-item',
                'plushie-morph-icon',
                darkMode && 'is-current',
              )}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                <circle cx="8" cy="8" r="2.8" stroke="currentColor" strokeWidth="1.45" />
                <path
                  d="M8 1.8V3M8 13V14.2M1.8 8H3M13 8H14.2M3.6 3.6L4.5 4.5M11.5 11.5L12.4 12.4M12.4 3.6L11.5 4.5M4.5 11.5L3.6 12.4"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                />
              </svg>
            </span>
          </span>
        </button>

        {/* Capability-gated Phone Tilt / Gyro toggle (iOS & Android touch devices only) */}
        {canGyro && onToggleGyro && (
          <button
            id="btn-toggle-gyro"
            type="button"
            className={clsx(
              'plushie-dock-btn',
              'plushie-dock-btn-icon',
              gyroEnabled && 'is-active',
            )}
            onClick={onToggleGyro}
            aria-label={gyroEnabled ? 'Disable phone tilt physics' : 'Enable phone tilt physics'}
            aria-pressed={gyroEnabled}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <rect
                x="5"
                y="2.4"
                width="6"
                height="11.2"
                rx="1.6"
                transform="rotate(-14 8 8)"
                stroke="currentColor"
                strokeWidth="1.4"
              />
              <path
                d="M2.2 6.4C1.8 7.5 1.8 8.7 2.2 9.8M13.8 6.2C14.2 7.3 14.2 8.5 13.8 9.6"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinecap="round"
              />
            </svg>
          </button>
        )}

        {/* Capability-gated Fullscreen toggle (hides Chrome UI on Android phones) */}
        {canFullscreen && onToggleFullscreen && (
          <button
            id="btn-toggle-fullscreen"
            type="button"
            className="plushie-dock-btn plushie-dock-btn-icon"
            onClick={onToggleFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            aria-pressed={isFullscreen}
          >
            <span className="plushie-morph-stack" aria-hidden="true">
              <span
                className={clsx(
                  'plushie-morph-item',
                  'plushie-morph-icon',
                  !isFullscreen && 'is-current',
                )}
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                  <path
                    d="M2.5 6V3.5C2.5 2.95 2.95 2.5 3.5 2.5H6M10 2.5H12.5C13.05 2.5 13.5 2.95 13.5 3.5V6M13.5 10V12.5C13.5 13.05 13.05 13.5 12.5 13.5H10M6 13.5H3.5C2.95 13.5 2.5 13.05 2.5 12.5V10"
                    stroke="currentColor"
                    strokeWidth="1.45"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
              <span
                className={clsx(
                  'plushie-morph-item',
                  'plushie-morph-icon',
                  isFullscreen && 'is-current',
                )}
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                  <path
                    d="M6 2.5V5C6 5.55 5.55 6 5 6H2.5M13.5 6H11C10.45 6 10 5.55 10 5V2.5M10 13.5V11C10 10.45 10.45 10 11 10H13.5M2.5 10H5C5.55 10 6 10.45 6 11V13.5"
                    stroke="currentColor"
                    strokeWidth="1.45"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
            </span>
          </button>
        )}
      </nav>
    </div>
  );
});
