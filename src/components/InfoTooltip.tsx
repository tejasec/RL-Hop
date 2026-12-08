import {
  ReactNode,
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

const HoverGuidesContext = createContext<boolean>(true);

export function HoverGuidesProvider({
  enabled,
  children,
}: {
  enabled: boolean;
  children: ReactNode;
}) {
  return (
    <HoverGuidesContext.Provider value={enabled}>
      {children}
    </HoverGuidesContext.Provider>
  );
}

export function useHoverGuidesEnabled(): boolean {
  return useContext(HoverGuidesContext);
}

interface InfoTooltipProps {
  text: string;
  children: ReactNode;
  className?: string;
}

export function InfoTooltip({ text, children, className = 'inline-flex' }: InfoTooltipProps) {
  const enabled = useHoverGuidesEnabled();
  const [visible, setVisible] = useState(false);
  const [coords, setCoords] = useState<{ left: number; top: number; above: boolean }>({
    left: 0,
    top: 0,
    above: true,
  });

  const anchorRef = useRef<HTMLSpanElement | null>(null);
  const timerRef = useRef<number | null>(null);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => {
    if (!enabled) {
      clearTimer();
      setVisible(false);
    }
    return () => clearTimer();
  }, [enabled]);

  const computePosition = () => {
    const el = anchorRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const clampedLeft = Math.max(128, Math.min(window.innerWidth - 128, centerX));
    const preferAbove = rect.top > 76;
    const top = preferAbove ? rect.top - 8 : rect.bottom + 8;
    setCoords({ left: clampedLeft, top, above: preferAbove });
  };

  const handleMouseEnter = () => {
    if (!enabled) return;
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      computePosition();
      setVisible(true);
    }, 250);
  };

  const handleMouseLeave = () => {
    clearTimer();
    setVisible(false);
  };

  return (
    <span
      ref={anchorRef}
      className={className}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onPointerDown={handleMouseLeave}
    >
      {children}
      {enabled &&
        visible &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="tooltip"
            className="pointer-events-none fixed z-[100] -translate-x-1/2 max-w-[240px] rounded-[6px] bg-[#141413] border border-[#3C3C39] px-2.5 py-1.5 text-[0.6875rem] leading-[1.35] text-[#E8E6E1] shadow-xl"
            style={{
              left: `${coords.left}px`,
              top: `${coords.top}px`,
              transform: coords.above
                ? 'translate(-50%, -100%)'
                : 'translate(-50%, 0)',
            }}
          >
            {text}
          </div>,
          document.body
        )}
    </span>
  );
}
