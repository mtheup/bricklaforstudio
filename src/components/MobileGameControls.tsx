import React, { useEffect, useRef, useState } from 'react';
import { ArrowUp, Crosshair, Hand } from 'lucide-react';
import { mobileTouchState, resetMobileTouchState } from '../../Engine/mobileTouchState';
import { Block } from '../types';

interface MobileGameControlsProps {
  visible: boolean;
  language: string;
  equippedTool: Block | null;
  shiftLock: boolean;
  onToggleShiftLock: () => void;
  onToolActivateStart: () => void;
  onToolActivateEnd: () => void;
}

const JOYSTICK_BASE_RADIUS = 56;
const JOYSTICK_MAX_TRAVEL = 42;

export function MobileGameControls({
  visible,
  language,
  equippedTool,
  shiftLock,
  onToggleShiftLock,
  onToolActivateStart,
  onToolActivateEnd,
}: MobileGameControlsProps) {
  const baseRef = useRef<HTMLDivElement>(null);
  const joystickPointerIdRef = useRef<number | null>(null);
  const jumpPointerIdRef = useRef<number | null>(null);
  const actionPointerIdRef = useRef<number | null>(null);

  const [knobOffset, setKnobOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [joystickActive, setJoystickActive] = useState(false);
  const [jumpPressed, setJumpPressed] = useState(false);
  const [actionPressed, setActionPressed] = useState(false);
  const actionPressedRef = useRef(false);

  useEffect(() => {
    if (!visible) {
      joystickPointerIdRef.current = null;
      jumpPointerIdRef.current = null;
      actionPointerIdRef.current = null;
      setKnobOffset({ x: 0, y: 0 });
      setJoystickActive(false);
      setJumpPressed(false);
      if (actionPressedRef.current) {
        actionPressedRef.current = false;
        setActionPressed(false);
        onToolActivateEnd();
      }
      resetMobileTouchState();
    }
    return () => {
      if (actionPressedRef.current) {
        actionPressedRef.current = false;
        onToolActivateEnd();
      }
      resetMobileTouchState();
    };
  }, [visible]);

  if (!visible) return null;

  const updateJoystickFromClient = (clientX: number, clientY: number) => {
    const el = baseRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    let dx = clientX - centerX;
    let dy = clientY - centerY;
    const dist = Math.hypot(dx, dy);

    if (dist > JOYSTICK_MAX_TRAVEL) {
      const scale = JOYSTICK_MAX_TRAVEL / dist;
      dx *= scale;
      dy *= scale;
    }

    setKnobOffset({ x: dx, y: dy });

    // Normalize -1..1 with a slight deadzone
    const normX = dx / JOYSTICK_MAX_TRAVEL;
    const normY = -dy / JOYSTICK_MAX_TRAVEL; // up on screen => forward (+1)
    const deadzone = 0.1;
    mobileTouchState.moveX = Math.abs(normX) < deadzone ? 0 : normX;
    mobileTouchState.moveY = Math.abs(normY) < deadzone ? 0 : normY;
    mobileTouchState.isTouchActive = true;
  };

  const releaseJoystick = () => {
    joystickPointerIdRef.current = null;
    setJoystickActive(false);
    setKnobOffset({ x: 0, y: 0 });
    mobileTouchState.moveX = 0;
    mobileTouchState.moveY = 0;
    mobileTouchState.isTouchActive = false;
  };

  const handleJoystickPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.preventDefault();
    if (joystickPointerIdRef.current !== null) return;
    joystickPointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    setJoystickActive(true);
    updateJoystickFromClient(e.clientX, e.clientY);
  };

  const handleJoystickPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joystickPointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    e.preventDefault();
    updateJoystickFromClient(e.clientX, e.clientY);
  };

  const handleJoystickPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joystickPointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    e.preventDefault();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}
    releaseJoystick();
  };

  const handleJumpPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.preventDefault();
    jumpPointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    setJumpPressed(true);
    mobileTouchState.jump = true;
  };

  const handleJumpPointerEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (jumpPointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    e.preventDefault();
    jumpPointerIdRef.current = null;
    setJumpPressed(false);
    mobileTouchState.jump = false;
  };

  const handleActionPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.preventDefault();
    actionPointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    actionPressedRef.current = true;
    setActionPressed(true);
    onToolActivateStart();
  };

  const handleActionPointerEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (actionPointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    e.preventDefault();
    actionPointerIdRef.current = null;
    if (actionPressedRef.current) {
      actionPressedRef.current = false;
      setActionPressed(false);
      onToolActivateEnd();
    }
  };

  return (
    <div
      className="fixed inset-0 pointer-events-none select-none"
      style={{ zIndex: 1250 }}
      aria-label={language === 'pt' ? 'Controles Mobile' : 'Mobile Controls'}
    >
      {/* Bottom-Left Virtual Thumbstick */}
      <div
        ref={baseRef}
        onPointerDown={handleJoystickPointerDown}
        onPointerMove={handleJoystickPointerMove}
        onPointerUp={handleJoystickPointerEnd}
        onPointerCancel={handleJoystickPointerEnd}
        className="pointer-events-auto touch-none fixed flex items-center justify-center rounded-full"
        style={{
          left: 'max(18px, env(safe-area-inset-left, 18px))',
          bottom: 'max(42px, calc(env(safe-area-inset-bottom, 0px) + 38px))',
          width: `${JOYSTICK_BASE_RADIUS * 2}px`,
          height: `${JOYSTICK_BASE_RADIUS * 2}px`,
          background: joystickActive ? 'rgba(20, 24, 32, 0.52)' : 'rgba(20, 24, 32, 0.34)',
          border: `2px solid ${joystickActive ? 'rgba(255, 255, 255, 0.65)' : 'rgba(255, 255, 255, 0.36)'}`,
          boxShadow: '0 4px 16px rgba(0, 0, 0, 0.35)',
          backdropFilter: 'blur(3px)',
        }}
      >
        {/* Subtle cardinal direction markers */}
        <span className="absolute top-2 text-[9px] font-bold text-white/45 pointer-events-none">▲</span>
        <span className="absolute bottom-2 text-[9px] font-bold text-white/45 pointer-events-none">▼</span>
        <span className="absolute left-2.5 text-[9px] font-bold text-white/45 pointer-events-none">◀</span>
        <span className="absolute right-2.5 text-[9px] font-bold text-white/45 pointer-events-none">▶</span>

        {/* Draggable Thumb Knob */}
        <div
          className="rounded-full pointer-events-none transition-transform duration-75"
          style={{
            width: '48px',
            height: '48px',
            transform: `translate(${knobOffset.x}px, ${knobOffset.y}px)`,
            transitionDuration: joystickActive ? '0ms' : '110ms',
            background: joystickActive
              ? 'radial-gradient(circle at 35% 35%, rgba(255,255,255,0.95), rgba(205,215,225,0.85))'
              : 'radial-gradient(circle at 35% 35%, rgba(255,255,255,0.8), rgba(190,200,210,0.65))',
            border: '2px solid rgba(0, 0, 0, 0.45)',
            boxShadow: '0 3px 10px rgba(0, 0, 0, 0.45)',
          }}
        />
      </div>

      {/* Bottom-Right Action Cluster */}
      <div
        className="pointer-events-none fixed flex items-end gap-3"
        style={{
          right: 'max(18px, env(safe-area-inset-right, 18px))',
          bottom: 'max(42px, calc(env(safe-area-inset-bottom, 0px) + 38px))',
        }}
      >
        {/* Equipped Tool Activation Button */}
        {equippedTool && (
          <button
            type="button"
            onPointerDown={handleActionPointerDown}
            onPointerUp={handleActionPointerEnd}
            onPointerCancel={handleActionPointerEnd}
            className="pointer-events-auto touch-none flex flex-col items-center justify-center rounded-full active:scale-95 transition-transform"
            style={{
              width: '60px',
              height: '60px',
              background: actionPressed ? 'rgba(204, 0, 0, 0.85)' : 'rgba(28, 32, 42, 0.6)',
              border: `2px solid ${actionPressed ? '#ffffff' : 'rgba(255, 255, 255, 0.45)'}`,
              color: '#ffffff',
              boxShadow: '0 4px 14px rgba(0, 0, 0, 0.4)',
              backdropFilter: 'blur(3px)',
            }}
            aria-label={language === 'pt' ? `Usar ${equippedTool.name || 'Ferramenta'}` : `Use ${equippedTool.name || 'Tool'}`}
          >
            <Hand size={22} />
            <span className="text-[9px] font-bold leading-none mt-0.5 max-w-[48px] truncate">
              {language === 'pt' ? 'Usar' : 'Use'}
            </span>
          </button>
        )}

        <div className="flex flex-col items-center gap-2.5">
          {/* Quick Shift-Lock / Camera Aim toggle */}
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              onToggleShiftLock();
            }}
            className="pointer-events-auto touch-none flex items-center justify-center rounded-full active:scale-90 transition-transform"
            style={{
              width: '44px',
              height: '44px',
              background: shiftLock
                ? 'radial-gradient(circle at center, rgba(0, 140, 255, 0.92), rgba(0, 80, 180, 0.85))'
                : 'radial-gradient(circle at 40% 35%, rgba(255, 255, 255, 0.2), rgba(20, 24, 32, 0.6))',
              border: `2px solid ${shiftLock ? '#ffffff' : 'rgba(255, 255, 255, 0.5)'}`,
              color: '#ffffff',
              boxShadow: shiftLock
                ? '0 0 12px rgba(0, 140, 255, 0.6), 0 3px 10px rgba(0, 0, 0, 0.4)'
                : '0 3px 10px rgba(0, 0, 0, 0.4), inset 0 1px 2px rgba(255, 255, 255, 0.3)',
              backdropFilter: 'blur(6px)',
              WebkitBackdropFilter: 'blur(6px)',
            }}
            title={language === 'pt' ? 'Trava de Câmera' : 'Camera Lock'}
            aria-label={language === 'pt' ? 'Trava de Câmera' : 'Camera Lock'}
          >
            <Crosshair size={20} strokeWidth={2.2} />
          </button>

          {/* Jump Button (Classic Roblox Style) */}
          <button
            type="button"
            onPointerDown={handleJumpPointerDown}
            onPointerUp={handleJumpPointerEnd}
            onPointerCancel={handleJumpPointerEnd}
            className="pointer-events-auto touch-none flex items-center justify-center rounded-full active:scale-90 transition-all duration-75"
            style={{
              width: '70px',
              height: '70px',
              background: jumpPressed
                ? 'radial-gradient(circle at center, rgba(255, 255, 255, 0.42), rgba(30, 35, 45, 0.75))'
                : 'radial-gradient(circle at 40% 35%, rgba(255, 255, 255, 0.22), rgba(15, 20, 28, 0.6))',
              border: `2.5px solid ${jumpPressed ? 'rgba(255, 255, 255, 0.95)' : 'rgba(255, 255, 255, 0.55)'}`,
              boxShadow: jumpPressed
                ? '0 0 16px rgba(255, 255, 255, 0.5), inset 0 2px 8px rgba(0, 0, 0, 0.45)'
                : '0 4px 16px rgba(0, 0, 0, 0.45), inset 0 1px 3px rgba(255, 255, 255, 0.35)',
              backdropFilter: 'blur(8px)',
              WebkitBackdropFilter: 'blur(8px)',
            }}
            aria-label={language === 'pt' ? 'Pular' : 'Jump'}
          >
            <svg
              width="36"
              height="36"
              viewBox="0 0 32 32"
              fill="none"
              style={{
                filter: 'drop-shadow(0 2px 4px rgba(0, 0, 0, 0.5))',
                transform: jumpPressed ? 'scale(0.95)' : 'scale(1)',
                transition: 'transform 0.05s ease',
              }}
            >
              <path
                d="M16 5.5L7 16.5H12V22.5H20V16.5H25L16 5.5Z"
                fill="white"
                stroke="rgba(0, 0, 0, 0.35)"
                strokeWidth="1"
                strokeLinejoin="round"
              />
              <rect
                x="8"
                y="24.5"
                width="16"
                height="2.5"
                rx="1.25"
                fill="white"
                stroke="rgba(0, 0, 0, 0.35)"
                strokeWidth="0.8"
              />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}
