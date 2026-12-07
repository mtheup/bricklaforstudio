import appConfigJson from '../appconfig.json';

export interface AppConfig {
  appName: string;
  appVersion: string;
  appDescription: string;
  links: {
    website: string;
    jobs: string;
    youtube: string;
    tutorial: string;
  };
  apis: {
    primaryFilterUrl: string;
    fallbackFilterUrl: string;
    primaryAssetFilterUrl: string;
    fallbackAssetFilterUrl: string;
    cloudinaryCloudName: string;
    cloudinaryUploadUrl: string;
    gameServerWsUrl?: string;
    gameServerHttpUrl?: string;
  };
  assets: {
    logoWithText: string;
    logoIcon: string;
    errorImage: string;
    studsTexture: string;
    landingBackground: string;
    plainSky: string;
    defaultAvatarPlaceholder: string;
    defaultFaceUrl: string;
    playIcon: string;
    staffBadges: Record<string, string>;
    defaultGameCovers: string[];
  };
  gameDefaults: {
    studToUnits: number;
    walkSpeed: number;
    jumpPower: number;
    maxHealth: number;
    fov: number;
  };
}

export const appConfig: AppConfig = appConfigJson;

export function getGameServerWsUrl(): string {
  const envUrl =
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_GAME_SERVER_WS_URL
      ? String((import.meta as any).env.VITE_GAME_SERVER_WS_URL).trim()
      : '';
  return envUrl || appConfig.apis.gameServerWsUrl || 'wss://gameserver.brickla.top';
}

export function getGameServerHttpUrl(): string {
  const envHttp =
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_GAME_SERVER_HTTP_URL
      ? String((import.meta as any).env.VITE_GAME_SERVER_HTTP_URL).trim()
      : '';
  if (envHttp) return envHttp.replace(/\/+$/, '');
  const ws = getGameServerWsUrl();
  if (ws.startsWith('wss://')) return 'https://' + ws.slice(6).replace(/\/+$/, '');
  if (ws.startsWith('ws://')) return 'http://' + ws.slice(5).replace(/\/+$/, '');
  return (appConfig.apis.gameServerHttpUrl || 'https://gameserver.brickla.top').replace(/\/+$/, '');
}

export default appConfig;
