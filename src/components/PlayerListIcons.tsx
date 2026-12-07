import React from 'react';
import appConfig from '../config/appConfig';

interface IconProps {
  size?: number;
  title?: string;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Amigo (Friend) — Two classic blocky character busts side-by-side
 * (Golden/blue character in front + green buddy character behind)
 */
export function PlayerListFriendIcon({ size = 15, title = 'Friend', className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      style={{ flexShrink: 0, display: 'inline-block', filter: 'drop-shadow(0 1px 1px rgba(0,0,0,0.75))', ...style }}
    >
      {title && <title>{title}</title>}
      <defs>
        <linearGradient id="plFriendBackHead" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#86efac" />
          <stop offset="100%" stopColor="#22c55e" />
        </linearGradient>
        <linearGradient id="plFriendBackTorso" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#22c55e" />
          <stop offset="100%" stopColor="#15803d" />
        </linearGradient>
        <linearGradient id="plFriendFrontHead" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fef08a" />
          <stop offset="100%" stopColor="#eab308" />
        </linearGradient>
        <linearGradient id="plFriendFrontTorso" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#60a5fa" />
          <stop offset="100%" stopColor="#1d4ed8" />
        </linearGradient>
      </defs>

      {/* Back Buddy (Right) - Head Stud + Blocky Head + Torso */}
      <rect x="9.2" y="1.5" width="2.6" height="1.2" rx="0.4" fill="#4ade80" stroke="#091e10" strokeWidth="0.8" />
      <rect x="7.8" y="2.4" width="5.4" height="4.8" rx="1.1" fill="url(#plFriendBackHead)" stroke="#091e10" strokeWidth="1" />
      <path
        d="M6.8 12.8C6.8 9.6 8.1 8.1 10.5 8.1C12.9 8.1 14.2 9.6 14.2 12.8V13.6H6.8V12.8Z"
        fill="url(#plFriendBackTorso)"
        stroke="#091e10"
        strokeWidth="1"
        strokeLinejoin="round"
      />

      {/* Front Buddy (Left) - Head Stud + Blocky Head + Torso */}
      <rect x="4.1" y="2.2" width="2.8" height="1.2" rx="0.4" fill="#fde047" stroke="#111827" strokeWidth="0.8" />
      <rect x="2.5" y="3.1" width="6" height="5.3" rx="1.2" fill="url(#plFriendFrontHead)" stroke="#111827" strokeWidth="1.05" />
      {/* Classic Eyes & Smile */}
      <circle cx="4.4" cy="5.4" r="0.55" fill="#111827" />
      <circle cx="6.6" cy="5.4" r="0.55" fill="#111827" />
      <path d="M4.3 6.8C4.8 7.35 6.2 7.35 6.7 6.8" stroke="#111827" strokeWidth="0.85" strokeLinecap="round" />

      {/* Front Buddy Torso */}
      <path
        d="M1.3 14.3C1.3 10.8 2.8 9.1 5.5 9.1C8.2 9.1 9.7 10.8 9.7 14.3V14.8H1.3V14.3Z"
        fill="url(#plFriendFrontTorso)"
        stroke="#111827"
        strokeWidth="1.05"
        strokeLinejoin="round"
      />
      {/* Glossy Torso Highlight */}
      <path d="M3.1 10.5H7.9" stroke="rgba(255,255,255,0.45)" strokeWidth="0.8" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Pedido de Amizade Recebido (Incoming Friend Request) —
 * Blocky character bust with a glowing green '+' badge
 */
export function PlayerListFriendIncomingIcon({ size = 15, title = 'Friend Request Received', className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      style={{ flexShrink: 0, display: 'inline-block', filter: 'drop-shadow(0 1px 1px rgba(0,0,0,0.8))', ...style }}
    >
      {title && <title>{title}</title>}
      <defs>
        <linearGradient id="plIncHead" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fef08a" />
          <stop offset="100%" stopColor="#eab308" />
        </linearGradient>
        <linearGradient id="plIncTorso" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#0284c7" />
        </linearGradient>
      </defs>

      {/* Blocky Character */}
      <rect x="4.3" y="1.6" width="2.8" height="1.2" rx="0.4" fill="#fde047" stroke="#111827" strokeWidth="0.8" />
      <rect x="2.7" y="2.5" width="6" height="5.3" rx="1.2" fill="url(#plIncHead)" stroke="#111827" strokeWidth="1.05" />
      <circle cx="4.6" cy="4.8" r="0.55" fill="#111827" />
      <circle cx="6.8" cy="4.8" r="0.55" fill="#111827" />
      <path d="M4.5 6.2C5.0 6.7 6.4 6.7 6.9 6.2" stroke="#111827" strokeWidth="0.85" strokeLinecap="round" />

      <path
        d="M1.4 13.8C1.4 10.4 2.9 8.7 5.7 8.7C8.5 8.7 10.0 10.4 10.0 13.8V14.5H1.4V13.8Z"
        fill="url(#plIncTorso)"
        stroke="#111827"
        strokeWidth="1.05"
        strokeLinejoin="round"
      />

      {/* Glowing Green Plus Badge */}
      <circle cx="11.8" cy="11.5" r="3.4" fill="#16a34a" stroke="#052e16" strokeWidth="1" />
      <path d="M11.8 9.6V13.4M9.9 11.5H13.7" stroke="#ffffff" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Pedido de Amizade Enviado (Outgoing / Pending Friend Request) —
 * Blocky character bust with a warm amber clock/pending badge
 */
export function PlayerListFriendPendingIcon({ size = 15, title = 'Friend Request Pending', className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      style={{ flexShrink: 0, display: 'inline-block', filter: 'drop-shadow(0 1px 1px rgba(0,0,0,0.8))', ...style }}
    >
      {title && <title>{title}</title>}
      <rect x="4.3" y="1.6" width="2.8" height="1.2" rx="0.4" fill="#cbd5e1" stroke="#1e293b" strokeWidth="0.8" />
      <rect x="2.7" y="2.5" width="6" height="5.3" rx="1.2" fill="#e2e8f0" stroke="#1e293b" strokeWidth="1.05" />
      <circle cx="4.6" cy="4.8" r="0.5" fill="#334155" />
      <circle cx="6.8" cy="4.8" r="0.5" fill="#334155" />
      <path
        d="M1.4 13.8C1.4 10.4 2.9 8.7 5.7 8.7C8.5 8.7 10.0 10.4 10.0 13.8V14.5H1.4V13.8Z"
        fill="#94a3b8"
        stroke="#1e293b"
        strokeWidth="1.05"
        strokeLinejoin="round"
      />
      {/* Mini Clock Badge */}
      <circle cx="11.8" cy="11.5" r="3.4" fill="#f59e0b" stroke="#451a03" strokeWidth="1" />
      <path d="M11.8 9.8V11.6L13.0 12.3" stroke="#ffffff" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * Criador do Mapa (Place Creator / Owner) —
 * Classic Golden Builder Hard-Hat / Hammer & Wrench badge
 */
export function PlayerListCreatorIcon({ size = 15, title = 'Place Creator', className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      style={{ flexShrink: 0, display: 'inline-block', filter: 'drop-shadow(0 1px 1px rgba(0,0,0,0.85))', ...style }}
    >
      {title && <title>{title}</title>}
      <defs>
        <linearGradient id="plCreatorHelmet" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fde047" />
          <stop offset="55%" stopColor="#f59e0b" />
          <stop offset="100%" stopColor="#d97706" />
        </linearGradient>
        <linearGradient id="plCreatorWrench" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#f8fafc" />
          <stop offset="100%" stopColor="#94a3b8" />
        </linearGradient>
      </defs>

      {/* Crossed Steel Wrench behind */}
      <path
        d="M3.2 12.8L12.5 3.5"
        stroke="#1e293b"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <path
        d="M3.2 12.8L12.5 3.5"
        stroke="url(#plCreatorWrench)"
        strokeWidth="1.8"
        strokeLinecap="round"
      />

      {/* Classic Builder Hard Hat in foreground */}
      <path
        d="M2.5 9.2C2.5 5.4 4.8 3.0 8.0 3.0C11.2 3.0 13.5 5.4 13.5 9.2H2.5Z"
        fill="url(#plCreatorHelmet)"
        stroke="#451a03"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      {/* Helmet Center Ridge */}
      <path
        d="M6.8 2.4H9.2V8.8H6.8V2.4Z"
        rx="0.6"
        fill="#fef08a"
        stroke="#451a03"
        strokeWidth="0.9"
      />
      {/* Helmet Brim */}
      <rect
        x="1.4"
        y="8.8"
        width="13.2"
        height="2.2"
        rx="1"
        fill="#f59e0b"
        stroke="#451a03"
        strokeWidth="1.05"
      />
      {/* Mini Gold Star on Helmet */}
      <circle cx="8" cy="6.2" r="1.1" fill="#dc2626" />
    </svg>
  );
}

/**
 * Administrador / Staff Brickla — Logo oficial do Brickla (/coisas/icone2.png)
 */
export function PlayerListAdminIcon({ size = 15, title = 'Administrator', className, style }: IconProps) {
  return (
    <img
      src={appConfig.assets.logoIcon}
      alt={title}
      title={title}
      width={size}
      height={size}
      className={className}
      style={{
        width: `${size}px`,
        height: `${size}px`,
        objectFit: 'contain',
        flexShrink: 0,
        display: 'inline-block',
        ...style
      }}
    />
  );
}

export function PlayerListDevIcon(props: IconProps) {
  return <PlayerListAdminIcon {...props} />;
}

export function PlayerListModIcon(props: IconProps) {
  return <PlayerListAdminIcon {...props} />;
}

/**
 * Ícone de Denunciar Jogador (Report Abuse Flag) no menu da PlayerList
 */
export function PlayerListReportIcon({ size = 14, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      style={{ flexShrink: 0, display: 'inline-block', ...style }}
    >
      <path d="M3.2 2V14.5" stroke="#cbd5e1" strokeWidth="1.5" strokeLinecap="round" />
      <path
        d="M3.8 2.4H12.8L10.8 5.6L12.8 8.8H3.8V2.4Z"
        fill="#ef4444"
        stroke="#7f1d1d"
        strokeWidth="0.9"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Ícone de Desfazer Amizade (Unfriend) no menu da PlayerList
 */
export function PlayerListUnfriendIcon({ size = 14, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      style={{ flexShrink: 0, display: 'inline-block', ...style }}
    >
      <rect x="2.7" y="2.4" width="5.8" height="5" rx="1.1" fill="#fca5a5" stroke="#111827" strokeWidth="1" />
      <path
        d="M1.5 13.6C1.5 10.4 2.9 8.7 5.6 8.7C8.3 8.7 9.7 10.4 9.7 13.6V14.3H1.5V13.6Z"
        fill="#ef4444"
        stroke="#111827"
        strokeWidth="1"
      />
      <circle cx="11.8" cy="11.5" r="3.3" fill="#dc2626" stroke="#450a0a" strokeWidth="0.95" />
      <path d="M10.2 11.5H13.4" stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

