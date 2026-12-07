import { X } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { CreatorName } from './CreatorName';
import { filterBadWords } from '../utils';

interface GameLoadingScreenProps {
  title?: string;
  creatorName?: string;
  creatorId?: string;
  onLeave?: () => void;
  isSiteLoading?: boolean;
}

export function GameLoadingScreen({
  title,
  creatorName,
  creatorId,
  onLeave,
  isSiteLoading = false,
}: GameLoadingScreenProps) {
  const { language } = useLanguage();

  const displayTitle = isSiteLoading
    ? 'Carregando Brickla...'
    : title
    ? filterBadWords(title)
    : language === 'pt'
    ? 'Carregando...'
    : 'Loading...';
  const hasCreator = !isSiteLoading && Boolean(creatorName || creatorId);

  return (
    <div
      className="game-loading-container fixed inset-0 w-full h-full z-[999999] flex flex-col justify-between select-none overflow-hidden"
      style={{
        width: '100%',
        height: '100%',
        backgroundColor: '#313131',
        backgroundImage: 'radial-gradient(rgba(255, 255, 255, 0.171) 2px, transparent 0)',
        backgroundSize: '30px 30px',
        backgroundPosition: '-5px -5px',
        fontFamily: "'Segoe UI', 'Source Sans Pro', Roboto, Helvetica, Arial, sans-serif",
      }}
    >
      {/* Top-Right Close Button */}
      <div className="flex justify-end items-start w-full pt-3 pr-4">
        {!isSiteLoading && onLeave && (
          <button
            type="button"
            onClick={onLeave}
            aria-label={language === 'pt' ? 'Fechar e sair' : 'Close and exit'}
            className="text-white/90 hover:text-white transition-opacity duration-150 cursor-pointer p-1"
            style={{
              background: 'transparent',
              border: 'none',
              boxShadow: 'none',
              outline: 'none',
              minWidth: 'auto',
              minHeight: 'auto',
            }}
          >
            <X className="w-8 h-8 stroke-[2]" />
          </button>
        )}
      </div>

      {/* Bottom Area: Title & Creator (Bottom-Left) + Spinner (Bottom-Right) */}
      <div className="flex flex-row items-end justify-between gap-6 w-full px-8 pb-8 md:px-14 md:pb-11">
        {/* Bottom-Left: Game Title and "By Creator" or Site Loading Text */}
        <div
          className={`flex flex-col text-left max-w-[70%] ${
            isSiteLoading ? 'min-h-[64px] md:min-h-[76px] justify-center' : ''
          }`}
        >
          <h1
            className={
              isSiteLoading
                ? 'text-3xl md:text-[44px] font-normal text-white leading-none tracking-normal'
                : 'text-2xl md:text-[32px] font-normal text-white leading-tight tracking-normal line-clamp-2'
            }
            style={{
              textShadow: '0 2px 6px rgba(0, 0, 0, 0.65)',
              fontFamily: "'Segoe UI', 'Source Sans Pro', Roboto, Helvetica, Arial, sans-serif",
            }}
          >
            {displayTitle}
          </h1>
          {hasCreator && (
            <p
              className="text-sm md:text-[18px] text-white/90 font-normal mt-1.5"
              style={{
                textShadow: '0 1px 4px rgba(0, 0, 0, 0.65)',
                fontFamily: "'Segoe UI', 'Source Sans Pro', Roboto, Helvetica, Arial, sans-serif",
              }}
            >
              By{' '}
              {creatorId ? (
                <CreatorName userId={creatorId} fallback={creatorName || 'Creator'} />
              ) : (
                creatorName
              )}
            </p>
          )}
        </div>

        {/* Bottom-Right: Circular Spinner with "Loading..." */}
        <div className="flex items-center justify-center shrink-0 mr-2 mb-1">
          <div className="relative flex items-center justify-center w-[92px] h-[92px]">
            {/* Subtle dark background ring track matching classic loading indicator */}
            <div
              className="absolute inset-0 rounded-full pointer-events-none"
              style={{
                border: '7px solid rgba(0, 0, 0, 0.45)',
              }}
            />

            {/* Requested Bootstrap spinner-border element */}
            <div
              className="spinner-border text-primary"
              role="status"
              style={{
                width: '92px',
                height: '92px',
                borderWidth: '7px',
              }}
            >
              <span className="visually-hidden">Loading...</span>
            </div>

            {/* Centered visible Loading... text */}
            <span
              className="absolute text-[13px] font-normal text-white/95 tracking-wide pointer-events-none select-none"
              style={{
                textShadow: '0 1px 3px rgba(0, 0, 0, 0.8)',
                fontFamily: "'Segoe UI', 'Source Sans Pro', Roboto, Helvetica, Arial, sans-serif",
              }}
            >
              Loading...
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
