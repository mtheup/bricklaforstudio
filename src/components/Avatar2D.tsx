import { useState } from 'react';
import { Avatar as AvatarType } from '../types';
import { Avatar3D } from './Avatar3D';

export function AvatarDisplay({
  avatar,
  userId,
  size = 'md',
  role,
  allowToggle = false
}: {
  avatar?: AvatarType | null;
  userId?: string | null;
  size?: 'sm' | 'md' | 'lg' | 'full';
  role?: 'co' | 'dev' | 'mod' | 'admin' | 'user' | null;
  allowToggle?: boolean;
}) {
  const [isInteractive, setIsInteractive] = useState(false);
  const containerSize = size === 'sm' ? 'w-16 h-16' : size === 'lg' ? 'w-48 h-48' : size === 'full' ? 'w-full h-full' : 'w-32 h-32';
  
  return (
    <div className={`${containerSize} flex items-center justify-center bg-transparent overflow-hidden relative group`}>
      <div className="w-full h-full flex items-center justify-center">
        {/* Use key to force reset camera position when toggling interaction */}
        <Avatar3D key={isInteractive ? '3d-on' : '3d-off'} avatar={avatar} userId={userId} isInteractive={isInteractive} role={role} />
      </div>
      
      {(allowToggle && size !== 'sm') && (
        <button 
          onClick={() => setIsInteractive(!isInteractive)}
          className={`absolute bottom-2 right-2 px-2 py-1 rounded bg-white shadow-sm border border-gray-300 transition-colors hover:bg-gray-50 flex items-center gap-1.5 z-10 ${isInteractive ? 'text-blue-600 border-blue-600 ring-2 ring-blue-100' : 'text-gray-600'}`}
          title={isInteractive ? "Reset View" : "3D Mode"}
        >
          <span className="text-[10px] font-bold uppercase tracking-tight">3D</span>
        </button>
      )}
    </div>
  );
}
