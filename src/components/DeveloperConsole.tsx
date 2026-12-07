import React, { useState, useEffect, useRef } from 'react';
import { Block, Game, UserProfile } from '../types';
import {
  activeSession,
  DevConsoleLogEntry,
  pushDevConsoleLog,
  clearDevConsoleLogs,
  classifyScriptExecution
} from '../api/GameApiBridge';
import { playerStateStore } from '../runtime/playerStateStore';
import { runLuaScript } from '../api/luaApi';
import { RemotePlayerState } from '../services/p2pService';
import { scriptReplicationService } from '../services/scriptReplicationService';

export type DevConsoleTabId = 'Log' | 'Scripts' | 'Stats';

interface DeveloperConsoleProps {
  visible: boolean;
  onClose: () => void;
  game: Game;
  profile: UserProfile | null;
  blocks: Block[];
  onBlockUpdate: (action: 'add' | 'update' | 'delete', block: Block) => void;
  remotePlayers: RemotePlayerState[];
  health: number;
  setHealth: (h: number) => void;
  walkSpeedRef: React.MutableRefObject<number>;
  onReloadMap?: () => void;
  onKickPlayer?: (targetUid: string, reason?: string, targetName?: string) => void;
  onOpenScriptInStudio?: (scriptId: string) => void;
  isStudioMode?: boolean;
  language?: string;
}

export function DeveloperConsole({
  visible,
  onClose,
  game,
  profile,
  blocks,
  onBlockUpdate,
  remotePlayers,
  health,
  setHealth,
  walkSpeedRef,
  onReloadMap,
  onKickPlayer,
  onOpenScriptInStudio,
  isStudioMode = false
}: DeveloperConsoleProps) {
  const [activeTab, setActiveTab] = useState<DevConsoleTabId>('Log');
  const [searchTerm, setSearchTerm] = useState('');
  const [wordWrap, setWordWrap] = useState(true);
  const [autoScroll, setAutoScroll] = useState(true);
  const [logs, setLogs] = useState<DevConsoleLogEntry[]>(() => [...(activeSession.devConsoleLogs || [])]);

  const [commandInput, setCommandInput] = useState('');
  const [commandHistory, setCommandHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number>(-1);
  const [expandedScriptId, setExpandedScriptId] = useState<string | null>(null);

  const [winPos, setWinPos] = useState<{ x: number; y: number }>(() => ({
    x: typeof window !== 'undefined' ? Math.max(20, Math.round((window.innerWidth - 640) / 2)) : 100,
    y: typeof window !== 'undefined' ? Math.max(20, Math.round((window.innerHeight - 400) / 2)) : 80
  }));
  const [winSize, setWinSize] = useState<{ width: number; height: number }>({
    width: 640,
    height: 400
  });

  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number }>({
    active: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0
  });
  const resizeRef = useRef<{ active: boolean; startX: number; startY: number; origW: number; origH: number }>({
    active: false,
    startX: 0,
    startY: 0,
    origW: 640,
    origH: 400
  });

  const [fps, setFps] = useState<number>(60);
  const logContainerRef = useRef<HTMLDivElement>(null);

  const isPlaceOwner = !!(
    profile?.uid &&
    game?.creatorId &&
    profile.uid === game.creatorId
  );
  const isBricklaAdmin = !!(
    profile?.isAdmin === true ||
    profile?.role === 'co' ||
    profile?.role === 'dev' ||
    profile?.role === 'mod'
  );

  useEffect(() => {
    setLogs([...(activeSession.devConsoleLogs || [])]);
    const handleLogs = (updated: DevConsoleLogEntry[]) => {
      setLogs(updated);
    };
    if (!activeSession.onDevConsoleLogCallbacks) {
      activeSession.onDevConsoleLogCallbacks = [];
    }
    activeSession.onDevConsoleLogCallbacks.push(handleLogs);
    return () => {
      const idx = activeSession.onDevConsoleLogCallbacks?.indexOf(handleLogs);
      if (idx !== undefined && idx !== -1) {
        activeSession.onDevConsoleLogCallbacks?.splice(idx, 1);
      }
    };
  }, []);

  const [, setScriptStatTick] = useState(0);

  useEffect(() => {
    if (autoScroll && logContainerRef.current && activeTab === 'Log') {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [logs, activeTab, autoScroll, visible]);

  useEffect(() => {
    if (!visible || activeTab !== 'Scripts') return;
    const iv = setInterval(() => {
      setScriptStatTick(t => (t + 1) % 1000000);
    }, 500);
    return () => clearInterval(iv);
  }, [visible, activeTab]);

  useEffect(() => {
    if (!visible) return;
    let frameCount = 0;
    let lastTime = performance.now();
    let rafId = 0;

    const measureFrame = (now: number) => {
      frameCount++;
      if (now - lastTime >= 1000) {
        const currentFps = Math.min(240, Math.max(1, Math.round((frameCount * 1000) / (now - lastTime))));
        setFps(currentFps);
        frameCount = 0;
        lastTime = now;
      }
      rafId = requestAnimationFrame(measureFrame);
    };
    rafId = requestAnimationFrame(measureFrame);
    return () => cancelAnimationFrame(rafId);
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    const handleMouseMove = (e: MouseEvent) => {
      if (dragRef.current.active) {
        const dx = e.clientX - dragRef.current.startX;
        const dy = e.clientY - dragRef.current.startY;
        const maxX = Math.max(0, window.innerWidth - 120);
        const maxY = Math.max(0, window.innerHeight - 60);
        setWinPos({
          x: Math.max(0, Math.min(maxX, dragRef.current.origX + dx)),
          y: Math.max(0, Math.min(maxY, dragRef.current.origY + dy))
        });
      } else if (resizeRef.current.active) {
        const dx = e.clientX - resizeRef.current.startX;
        const dy = e.clientY - resizeRef.current.startY;
        setWinSize({
          width: Math.max(420, Math.min(window.innerWidth - 20, resizeRef.current.origW + dx)),
          height: Math.max(240, Math.min(window.innerHeight - 20, resizeRef.current.origH + dy))
        });
      }
    };
    const handleMouseUp = () => {
      dragRef.current.active = false;
      resizeRef.current.active = false;
    };
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [visible]);

  const getAllRemotePlayers = (): RemotePlayerState[] => {
    const fromSession = activeSession.getRemotePlayers?.() || [];
    const map = new Map<string, RemotePlayerState>();
    remotePlayers.forEach(p => {
      if (p && (p.uid || p.displayName)) map.set(p.uid || p.displayName, p);
    });
    fromSession.forEach(p => {
      if (p && (p.uid || p.displayName)) map.set(p.uid || p.displayName, p);
    });
    return Array.from(map.values());
  };

  const findTargetRemotePlayer = (query?: string): RemotePlayerState | undefined => {
    if (!query) return undefined;
    const qClean = query.trim().replace(/^@/, '').toLowerCase();
    const list = getAllRemotePlayers();
    return (
      list.find(
        p =>
          (p.displayName || '').trim().toLowerCase() === qClean ||
          (p.uid || '').trim().toLowerCase() === qClean
      ) ||
      list.find(p => (p.displayName || '').trim().toLowerCase().startsWith(qClean)) ||
      list.find(p => (p.displayName || '').trim().toLowerCase().includes(qClean))
    );
  };

  const isQueryMe = (query?: string): boolean => {
    if (!query) return false;
    const qClean = query.trim().replace(/^@/, '').toLowerCase();
    const myName = (profile?.displayName || 'Guest').trim().toLowerCase();
    const myUid = (profile?.uid || '').trim().toLowerCase();
    return (
      qClean === 'me' ||
      qClean === myName ||
      (myUid !== '' && qClean === myUid) ||
      (myName.length > 0 && myName.startsWith(qClean) && !findTargetRemotePlayer(query))
    );
  };

  const handleCommandExecute = (e: React.FormEvent) => {
    e.preventDefault();
    const rawCmd = commandInput.trim();
    if (!rawCmd) return;

    setCommandHistory(prev => [...prev.filter(c => c !== rawCmd), rawCmd]);
    setHistoryIndex(-1);
    setCommandInput('');

    pushDevConsoleLog(`> ${rawCmd}`, 'info', 'client', 'CommandLine');

    if (rawCmd.startsWith('/')) {
      const parts = rawCmd.slice(1).trim().split(/\s+/);
      const cmd = (parts[0] || '').toLowerCase();
      const arg1 = parts[1];
      const arg2 = parts[2];
      const arg3 = parts[3];

      if (cmd === 'help' || cmd === '?') {
        const helpLines = [
          'Comandos disponíveis (/help):',
          '  /kick <username> [motivo]  - Expulsa um jogador do servidor',
          '  /kill [username]           - Mata você ou o jogador informado',
          '  /heal [username]           - Cura você ou o jogador informado',
          '  /respawn [username]        - Reinicia o personagem',
          '  /bring <username>          - Puxa um jogador até sua posição',
          '  /goto <username>           - Teleporta você até um jogador',
          '  /tp <x> <y> <z>            - Teleporta para coordenadas X Y Z',
          '  /speed <valor> [username]  - Altera a velocidade (padrão: 16)',
          '  /jumppower <valor>         - Altera a força do pulo (padrão: 50)',
          '  /scale <valor> [username]  - Altera o tamanho do avatar (0.2 a 5)',
          '  /time <0-24>               - Altera o horário do mapa',
          '  /client <lua>              - Executa Lua localmente no cliente',
          '  /scopes [api]              - Lista escopos (server/client) e divisão de funções',
          '  /replication               - Mostra status do serviço de replicação de scripts + P2P',
          '  /reload                    - Recarrega o mapa e todos os scripts',
          '  /clear                     - Limpa os logs do console'
        ];
        helpLines.forEach(line => pushDevConsoleLog(line, 'info', 'client', 'Help'));
        return;
      }

      if (cmd === 'scopes' || cmd === 'replication') {
        const diag = scriptReplicationService.getDiagnostics(blocks);
        const peerRole = diag.peerRole;

        if (cmd === 'replication' || arg1?.toLowerCase() === 'api') {
          const breakdown = scriptReplicationService.getLocalityBreakdown();
          pushDevConsoleLog(
            `[ScriptReplicationService] peer=${peerRole} | p2p=${diag.p2pAttached ? 'conectado' : 'offline'} | epoch=${diag.hostEpoch} | rev=${diag.revCounter} | tracked=${diag.trackedCount} | runtimeClient=${diag.runtimeClientScriptsCount} | htmlMounts=${diag.htmlMountsCount}`,
            'info',
            'client',
            'Replication'
          );
          pushDevConsoleLog(
            `  LOCAL (${breakdown.local.length}): ${breakdown.local.map(f => f.api).join(', ')}`,
            'info',
            'client',
            'Replication'
          );
          pushDevConsoleLog(
            `  SERVER_REPLICATED (${breakdown.server_replicated.length}): ${breakdown.server_replicated.map(f => `${f.api}[${f.mechanism}]`).join(', ')}`,
            'info',
            'server',
            'Replication'
          );
          pushDevConsoleLog(
            `  SHARED_READ (${breakdown.shared_read.length}): ${breakdown.shared_read.map(f => f.api).join(', ')}`,
            'info',
            'client',
            'Replication'
          );
          pushDevConsoleLog(
            `  CLIENT_BRIDGE (${breakdown.client_bridge.length}): ${breakdown.client_bridge.map(f => `${f.api}[${f.mechanism}]`).join(', ')}`,
            'info',
            'client',
            'Replication'
          );
          if (cmd === 'replication' && diag.scripts.length === 0) return;
          if (arg1?.toLowerCase() === 'api') return;
        }

        const allScripts = blocks.filter(b => b.type === 'Script' || Boolean(b.source));
        if (allScripts.length === 0) {
          pushDevConsoleLog(`Nenhum script carregado. PeerRole atual: ${peerRole}.`, 'info', 'client', 'Scopes');
          return;
        }
        pushDevConsoleLog(
          `Escopos de scripts (peerRole=${peerRole}, total=${allScripts.length}, p2p=${diag.p2pAttached ? 'on' : 'off'}, rev=${diag.revCounter}):`,
          'info',
          'client',
          'Scopes'
        );
        allScripts.forEach(scr => {
          const stat = activeSession.scriptStatsMap?.get(scr.id);
          const sc = stat?.scope || classifyScriptExecution(scr, blocks).scope;
          const role = stat?.peerRole || peerRole;
          const runs = stat?.runs ?? 0;
          const errs = stat?.errors ?? 0;
          const dItem = diag.scripts.find(s => s.id === scr.id);
          const parentBlock = blocks.find(b => b.id === scr.parentId);
          const loc = parentBlock ? `${parentBlock.name || 'Part'}.${scr.name || 'Script'}` : `${scr.parentId || 'Workspace'}.${scr.name || 'Script'}`;
          pushDevConsoleLog(
            `  [${scr.id}] ${loc} -> scope=${sc} | peer=${role} | rev=${dItem?.rev ?? 0}${dItem?.hasHtml ? ' | @HTML' : ''} | runs=${runs} | errors=${errs}`,
            errs > 0 ? 'warning' : 'info',
            sc,
            'Scopes'
          );
        });
        return;
      }

      if (cmd === 'clear' || cmd === 'cls') {
        clearDevConsoleLogs();
        return;
      }

      const isDedicatedServerSession = Boolean(
        activeSession.isMultiplayerPlay &&
          activeSession.p2pManager?.isDedicatedServer &&
          activeSession.isHostAuthority === false
      );

      if (cmd === 'client') {
        const localCode = rawCmd.replace(/^\/client\s*/i, '').trim();
        if (!localCode) {
          pushDevConsoleLog('Uso: /client <codigo lua>', 'warning', 'client', 'CommandLine');
          return;
        }
        try {
          const dummyClientBlock: Block = {
            id: 'devconsole_client_cmd',
            name: 'ClientCommandBar',
            type: 'Script',
            parentId: 'GuiScripts',
            x: 0,
            y: 0,
            z: 0,
            color: '#ffffff',
            source: localCode
          };
          runLuaScript(
            localCode,
            blocks,
            onBlockUpdate,
            () => {},
            profile?.displayName || 'Developer',
            {
              getHealth: () => health,
              setHealth: (h: number) => setHealth(h),
              getWalkSpeed: () => walkSpeedRef.current,
              setWalkSpeed: (s: number) => {
                walkSpeedRef.current = s;
              }
            },
            dummyClientBlock,
            'none'
          );
        } catch (err: any) {
          pushDevConsoleLog(`[Error] ${err?.message || String(err)}`, 'error', 'client', 'CommandLine');
        }
        return;
      }

      if (cmd === 'reload') {
        if (isDedicatedServerSession) {
          activeSession.p2pManager?.sendAdminCommand({ action: 'reload' });
          pushDevConsoleLog('Solicitado reload do mapa ao servidor...', 'info', 'server', 'CommandLine');
          return;
        }
        if (onReloadMap) {
          onReloadMap();
          pushDevConsoleLog('Mapa e scripts recarregados.', 'info', 'server', 'CommandLine');
        }
        return;
      }

      if (cmd === 'kick' || cmd === 'kicks') {
        if (!arg1) {
          pushDevConsoleLog('Uso: /kick <username> [motivo]', 'warning', 'server', 'CommandLine');
          return;
        }
        const myName = profile?.displayName || 'Guest';
        const myUid = activeSession.p2pManager?.getMyUid?.() || profile?.uid || 'local_guest';

        // Support multi-word usernames if a player's displayName contains spaces
        const restText = parts.slice(1).join(' ');
        const allRemote = getAllRemotePlayers();
        let matchedRemote = allRemote.find(
          p => p.displayName && restText.toLowerCase().startsWith(p.displayName.toLowerCase())
        );
        let reason: string | undefined;

        if (matchedRemote) {
          reason = restText.slice(matchedRemote.displayName.length).trim() || undefined;
        } else {
          matchedRemote = findTargetRemotePlayer(arg1);
          reason = parts.slice(2).join(' ') || undefined;
        }

        if (isDedicatedServerSession) {
          const tUid = matchedRemote?.uid || (isQueryMe(arg1) ? myUid : '');
          const tName = matchedRemote?.displayName || (isQueryMe(arg1) ? myName : arg1.replace(/^@/, ''));
          activeSession.p2pManager?.sendAdminCommand({
            action: 'kick',
            targetUid: tUid,
            targetName: tName,
            ...(reason ? { reason } : {})
          });
          return;
        }

        if (matchedRemote) {
          onKickPlayer?.(matchedRemote.uid, reason, matchedRemote.displayName);
          pushDevConsoleLog(
            `Jogador ${matchedRemote.displayName} foi expulso do servidor.${reason ? ` (${reason})` : ''}`,
            'info',
            'server',
            'CommandLine'
          );
          return;
        }

        if (isQueryMe(arg1) || restText.toLowerCase().startsWith(myName.toLowerCase())) {
          const selfReason = restText.toLowerCase().startsWith(myName.toLowerCase())
            ? restText.slice(myName.length).trim() || undefined
            : parts.slice(2).join(' ') || undefined;
          pushDevConsoleLog(`Expulsando ${myName} do servidor...`, 'info', 'server', 'CommandLine');
          onKickPlayer?.(myUid, selfReason, myName);
          return;
        }

        // Even if not in local array yet, broadcast kick by username over network so the target client receives it
        onKickPlayer?.('', reason, arg1.replace(/^@/, ''));
        pushDevConsoleLog(
          `Comando de kick enviado para "${arg1.replace(/^@/, '')}".`,
          'info',
          'server',
          'CommandLine'
        );
        return;
      }

      if (cmd === 'kill') {
        if (isDedicatedServerSession) {
          activeSession.p2pManager?.sendAdminCommand({
            action: 'kill',
            targetName: arg1 || 'me'
          });
          return;
        }
        const myName = profile?.displayName || 'Player';
        const myUid = activeSession.p2pManager?.getMyUid?.() || profile?.uid || 'local_player';
        if (!arg1 || arg1.toLowerCase() === myName.toLowerCase() || arg1.toLowerCase() === 'me') {
          if (activeSession.isHostAuthority !== false) {
            playerStateStore.setHealth(myUid, 0);
          }
          setHealth(0);
          pushDevConsoleLog(`Killed ${myName}`, 'info', 'server', 'CommandLine');
        } else {
          if (activeSession.isHostAuthority === false) {
            pushDevConsoleLog('[Scope] Apenas o Host pode alterar a vida de outros jogadores.', 'warning', 'client', 'CommandLine');
            return;
          }
          if (arg1.toLowerCase() === 'all') {
            playerStateStore.setHealth(myUid, 0);
            setHealth(0);
            getAllRemotePlayers().forEach(rp => {
              if (rp.uid) playerStateStore.setHealth(rp.uid, 0);
            });
            pushDevConsoleLog('Killed all players.', 'info', 'server', 'CommandLine');
          } else {
            const target = findTargetRemotePlayer(arg1);
            if (!target?.uid) {
              pushDevConsoleLog(`Jogador "${arg1}" não encontrado.`, 'error', 'server', 'CommandLine');
              return;
            }
            playerStateStore.setHealth(target.uid, 0);
            pushDevConsoleLog(`Killed ${target.displayName || arg1}`, 'info', 'server', 'CommandLine');
          }
        }
        return;
      }

      if (cmd === 'heal') {
        if (isDedicatedServerSession) {
          activeSession.p2pManager?.sendAdminCommand({
            action: 'heal',
            targetName: arg1 || 'me'
          });
          return;
        }
        const myName = profile?.displayName || 'Player';
        const myUid = activeSession.p2pManager?.getMyUid?.() || profile?.uid || 'local_player';
        const maxH = activeSession.localPlayerMaxHealth ?? 100;
        if (!arg1 || arg1.toLowerCase() === myName.toLowerCase() || arg1.toLowerCase() === 'me') {
          if (activeSession.isHostAuthority !== false) {
            playerStateStore.setHealth(myUid, maxH);
          }
          setHealth(maxH);
          pushDevConsoleLog(`Healed ${myName}`, 'info', 'server', 'CommandLine');
        } else {
          if (activeSession.isHostAuthority === false) {
            pushDevConsoleLog('[Scope] Apenas o Host pode curar outros jogadores.', 'warning', 'client', 'CommandLine');
            return;
          }
          const target = findTargetRemotePlayer(arg1);
          if (!target?.uid) {
            pushDevConsoleLog(`Jogador "${arg1}" não encontrado.`, 'error', 'server', 'CommandLine');
            return;
          }
          const targetMaxH = playerStateStore.getState(target.uid)?.maxHealth ?? 100;
          playerStateStore.setHealth(target.uid, targetMaxH);
          pushDevConsoleLog(`Healed ${target.displayName || arg1}`, 'info', 'server', 'CommandLine');
        }
        return;
      }

      if (cmd === 'respawn') {
        if (isDedicatedServerSession) {
          activeSession.p2pManager?.sendAdminCommand({
            action: 'respawn',
            targetName: arg1 || 'me'
          });
          return;
        }
        const myName = profile?.displayName || 'Player';
        if (!arg1 || arg1.toLowerCase() === myName.toLowerCase() || arg1.toLowerCase() === 'me') {
          activeSession.respawnPlayerCallback?.();
          pushDevConsoleLog(`Respawned ${myName}`, 'info', 'client', 'CommandLine');
        } else {
          if (activeSession.isHostAuthority === false) {
            pushDevConsoleLog('[Scope] Apenas o Host pode dar respawn em outros jogadores.', 'warning', 'client', 'CommandLine');
            return;
          }
          const target = findTargetRemotePlayer(arg1);
          if (!target?.uid) {
            pushDevConsoleLog(`Jogador "${arg1}" não encontrado.`, 'error', 'server', 'CommandLine');
            return;
          }
          const emitUnicast = activeSession.sendNetworkMessageToUid || activeSession.sendNetworkMessage;
          emitUnicast?.(target.uid, 'REMOTE_PLAYER_ACTION', {
            targetUid: target.uid,
            targetName: target.displayName || arg1,
            action: 'respawn'
          });
          pushDevConsoleLog(`Respawned ${target.displayName || arg1}`, 'info', 'server', 'CommandLine');
        }
        return;
      }

      if (cmd === 'bring') {
        if (!arg1) {
          pushDevConsoleLog('Uso: /bring <username>', 'warning', 'server', 'CommandLine');
          return;
        }
        if (isDedicatedServerSession) {
          activeSession.p2pManager?.sendAdminCommand({
            action: 'bring',
            targetName: arg1
          });
          return;
        }
        if (activeSession.isHostAuthority === false) {
          pushDevConsoleLog('[Scope] Apenas o Host pode puxar outros jogadores.', 'warning', 'client', 'CommandLine');
          return;
        }
        const target = findTargetRemotePlayer(arg1);
        if (!target || !target.uid) {
          pushDevConsoleLog(`Jogador "${arg1}" não encontrado.`, 'error', 'server', 'CommandLine');
          return;
        }
        const myPos = activeSession.localPlayerState?.getPosition?.() || { x: 0, y: 4, z: 0 };
        const emitUnicast = activeSession.sendNetworkMessageToUid || activeSession.sendNetworkMessage;
        emitUnicast?.(target.uid, 'REMOTE_PLAYER_ACTION', {
          targetUid: target.uid,
          targetName: target.displayName,
          action: 'teleport',
          position: { x: myPos.x + 2, y: myPos.y, z: myPos.z }
        });
        pushDevConsoleLog(`Puxou ${target.displayName} até você.`, 'info', 'server', 'CommandLine');
        return;
      }

      if (cmd === 'goto' || (cmd === 'tp' && arg1 && arg2 === undefined)) {
        if (!arg1) {
          pushDevConsoleLog('Uso: /goto <username>', 'warning', 'client', 'CommandLine');
          return;
        }
        if (isDedicatedServerSession) {
          activeSession.p2pManager?.sendAdminCommand({
            action: 'goto',
            targetName: arg1
          });
          return;
        }
        const target = findTargetRemotePlayer(arg1);
        if (!target) {
          pushDevConsoleLog(`Jogador "${arg1}" não encontrado.`, 'error', 'client', 'CommandLine');
          return;
        }
        activeSession.teleportPlayerCallback?.({ x: target.x + 2, y: target.y, z: target.z });
        pushDevConsoleLog(`Teleportado até ${target.displayName}.`, 'info', 'client', 'CommandLine');
        return;
      }

      if (cmd === 'tp' && arg1 !== undefined && arg2 !== undefined && arg3 !== undefined) {
        const tx = Number(arg1) || 0;
        const ty = Number(arg2) || 5;
        const tz = Number(arg3) || 0;
        if (isDedicatedServerSession) {
          activeSession.p2pManager?.sendAdminCommand({
            action: 'tp',
            x: tx,
            y: ty,
            z: tz
          });
          return;
        }
        activeSession.teleportPlayerCallback?.({ x: tx, y: ty, z: tz });
        pushDevConsoleLog(`Teleported to (${tx}, ${ty}, ${tz})`, 'info', 'client', 'CommandLine');
        return;
      }

      if (cmd === 'speed') {
        const spd = Math.max(0, Math.min(200, Number(arg1) || 16));
        if (isDedicatedServerSession) {
          activeSession.p2pManager?.sendAdminCommand({
            action: 'speed',
            value: spd,
            targetName: arg2 || 'me'
          });
          return;
        }
        const myUid = activeSession.p2pManager?.getMyUid?.() || profile?.uid || 'local_player';
        if (!arg2 || arg2.toLowerCase() === 'me' || arg2.toLowerCase() === (profile?.displayName || '').toLowerCase()) {
          if (activeSession.isHostAuthority !== false) {
            playerStateStore.setWalkSpeed(myUid, spd);
          }
          walkSpeedRef.current = spd;
          pushDevConsoleLog(`WalkSpeed = ${spd}`, 'info', 'client', 'CommandLine');
        } else {
          if (activeSession.isHostAuthority === false) {
            pushDevConsoleLog('[Scope] Apenas o Host pode alterar a velocidade de outros jogadores.', 'warning', 'client', 'CommandLine');
            return;
          }
          const target = findTargetRemotePlayer(arg2);
          if (!target?.uid) {
            pushDevConsoleLog(`Jogador "${arg2}" não encontrado.`, 'error', 'server', 'CommandLine');
            return;
          }
          playerStateStore.setWalkSpeed(target.uid, spd);
          pushDevConsoleLog(`WalkSpeed de ${target.displayName || arg2} = ${spd}`, 'info', 'server', 'CommandLine');
        }
        return;
      }

      if (cmd === 'jumppower') {
        const jp = Math.max(0, Math.min(250, Number(arg1) || 50));
        if (isDedicatedServerSession) {
          activeSession.p2pManager?.sendAdminCommand({
            action: 'jumppower',
            value: jp,
            targetName: arg2 || 'me'
          });
          return;
        }
        activeSession.localPlayerJumpPower = jp;
        pushDevConsoleLog(`JumpPower = ${jp}`, 'info', 'client', 'CommandLine');
        return;
      }

      if (cmd === 'scale') {
        const sc = Math.max(0.2, Math.min(5, Number(arg1) || 1));
        if (isDedicatedServerSession) {
          activeSession.p2pManager?.sendAdminCommand({
            action: 'scale',
            value: sc,
            targetName: arg2 || 'me'
          });
          return;
        }
        const myUid = activeSession.p2pManager?.getMyUid?.() || profile?.uid || 'local_player';
        if (!arg2 || arg2.toLowerCase() === 'me' || arg2.toLowerCase() === (profile?.displayName || '').toLowerCase()) {
          if (activeSession.isHostAuthority !== false) {
            playerStateStore.setScale(myUid, sc);
          }
          activeSession.localPlayerScale = sc;
          activeSession.onAvatarChangeCallbacks?.forEach(cb => cb());
          pushDevConsoleLog(`Scale = ${sc}`, 'info', 'client', 'CommandLine');
        } else {
          if (activeSession.isHostAuthority === false) {
            pushDevConsoleLog('[Scope] Apenas o Host pode alterar a escala de outros jogadores.', 'warning', 'client', 'CommandLine');
            return;
          }
          const target = findTargetRemotePlayer(arg2);
          if (!target?.uid) {
            pushDevConsoleLog(`Jogador "${arg2}" não encontrado.`, 'error', 'server', 'CommandLine');
            return;
          }
          playerStateStore.setScale(target.uid, sc);
          pushDevConsoleLog(`Scale de ${target.displayName || arg2} = ${sc}`, 'info', 'server', 'CommandLine');
        }
        return;
      }

      if (cmd === 'time') {
        const hr = Math.max(0, Math.min(24, Number(arg1) ?? 14));
        if (isDedicatedServerSession) {
          activeSession.p2pManager?.sendAdminCommand({
            action: 'time',
            value: hr
          });
          return;
        }
        activeSession.lighting.time = hr;
        activeSession.lighting.onChangeCallbacks?.forEach(cb => cb());
        if (activeSession.isHostAuthority !== false) {
          activeSession.sendNetworkMessage?.('SYNC_LIGHTING', activeSession.lighting);
        }
        pushDevConsoleLog(`Lighting.Time = ${hr}`, 'info', activeSession.isHostAuthority !== false ? 'server' : 'client', 'CommandLine');
        return;
      }

      pushDevConsoleLog(`Comando desconhecido "/${cmd}". Digite /help para ver os comandos.`, 'warning', 'client', 'CommandLine');
      return;
    }

    if (
      activeSession.isMultiplayerPlay &&
      activeSession.p2pManager?.isDedicatedServer &&
      activeSession.isHostAuthority === false
    ) {
      const sent = activeSession.p2pManager.sendAdminCommand({
        action: 'exec_lua',
        code: rawCmd
      });
      if (!sent) {
        pushDevConsoleLog('[Erro] Sem conexão ativa com o servidor.', 'error', 'client', 'CommandLine');
      }
      return;
    }

    try {
      const dummyScriptBlock: Block = {
        id: 'devconsole_cmd',
        name: 'CommandBar',
        type: 'Script',
        parentId: 'Workspace',
        x: 0,
        y: 0,
        z: 0,
        color: '#ffffff',
        source: rawCmd
      };

      runLuaScript(
        rawCmd,
        blocks,
        (action, updatedBlock) => {
          onBlockUpdate(action, updatedBlock);
        },
        () => {},
        profile?.displayName || 'Developer',
        {
          getHealth: () => health,
          setHealth: (h: number) => setHealth(h),
          getWalkSpeed: () => walkSpeedRef.current,
          setWalkSpeed: (s: number) => {
            walkSpeedRef.current = s;
          }
        },
        dummyScriptBlock,
        'none'
      );
    } catch (err: any) {
      pushDevConsoleLog(`[Error] ${err?.message || String(err)}`, 'error', 'client', 'CommandLine');
    }
  };

  if (!visible || (!isPlaceOwner && !isBricklaAdmin)) {
    return null;
  }

  const tabs: { id: DevConsoleTabId; label: string }[] = [
    { id: 'Log', label: 'Log' },
    { id: 'Scripts', label: 'Scripts' },
    { id: 'Stats', label: 'Stats' }
  ];

  const q = searchTerm.trim().toLowerCase();

  const displayedLogs = logs.filter(entry => {
    if (!q) return true;
    return (
      entry.message.toLowerCase().includes(q) ||
      (entry.scriptName && entry.scriptName.toLowerCase().includes(q)) ||
      (entry.source && entry.source.toLowerCase().includes(q)) ||
      entry.timestamp.toLowerCase().includes(q)
    );
  });

  const getLogColor = (type: DevConsoleLogEntry['type']) => {
    switch (type) {
      case 'error':
        return '#ff4444';
      case 'warning':
        return '#ffaa00';
      case 'info':
        return '#4299ff';
      default:
        return '#ffffff';
    }
  };

  const partCount = blocks.filter(b => b.type !== 'Script' && b.type !== 'Folder' && b.type !== 'Image').length;
  const scriptBlocks = blocks.filter(b => b.type === 'Script' || Boolean(b.source));
  const physicsBodyCount = activeSession.physicsEngine?.bodies?.size ?? 0;
  const audioCount = activeSession.activeAudioElements?.size ?? 0;
  const timerCount = activeSession.activeTimers?.length ?? 0;
  const tweenCount = activeSession.tweens?.length ?? 0;
  const zoneCount = activeSession.zoneListeners?.length ?? activeSession.zones?.length ?? 0;

  return (
    <div
      id="DeveloperConsole"
      onClick={e => e.stopPropagation()}
      onMouseDown={e => e.stopPropagation()}
      style={{
        position: 'fixed',
        left: `${winPos.x}px`,
        top: `${winPos.y}px`,
        width: `${winSize.width}px`,
        height: `${winSize.height}px`,
        backgroundColor: 'rgba(24, 24, 24, 0.88)',
        border: '1px solid rgba(255, 255, 255, 0.22)',
        boxShadow: '0 8px 28px rgba(0, 0, 0, 0.75)',
        zIndex: 99990,
        display: 'flex',
        flexDirection: 'column',
        fontFamily: 'Arial, sans-serif',
        color: '#ffffff',
        userSelect: 'none',
        pointerEvents: 'auto',
        boxSizing: 'border-box'
      }}
    >
      {/* TITLEBAR */}
      <div
        onMouseDown={e => {
          if ((e.target as HTMLElement).tagName === 'BUTTON') return;
          dragRef.current = {
            active: true,
            startX: e.clientX,
            startY: e.clientY,
            origX: winPos.x,
            origY: winPos.y
          };
        }}
        style={{
          height: '26px',
          backgroundColor: 'rgba(15, 15, 15, 0.96)',
          borderBottom: '1px solid rgba(255, 255, 255, 0.15)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 6px 0 10px',
          cursor: 'move',
          flexShrink: 0
        }}
      >
        <span style={{ fontWeight: 'bold', fontSize: '12.5px', color: '#ffffff' }}>
          Developer Console
        </span>

        <button
          type="button"
          onClick={onClose}
          style={{
            width: '20px',
            height: '18px',
            backgroundColor: 'rgba(55, 55, 55, 0.9)',
            border: '1px solid rgba(255, 255, 255, 0.25)',
            color: '#ffffff',
            fontWeight: 'bold',
            fontSize: '11px',
            lineHeight: 1,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 0
          }}
        >
          ✕
        </button>
      </div>

      {/* TABS ROW */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '2px',
          padding: '4px 6px 0 6px',
          backgroundColor: 'rgba(20, 20, 20, 0.9)',
          borderBottom: '1px solid rgba(255, 255, 255, 0.18)',
          flexShrink: 0
        }}
      >
        {tabs.map(t => {
          const isSelected = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              style={{
                height: '22px',
                padding: '0 12px',
                backgroundColor: isSelected ? 'rgba(72, 72, 72, 0.95)' : 'rgba(38, 38, 38, 0.85)',
                borderTop: isSelected ? '2px solid #4299ff' : '1px solid rgba(255, 255, 255, 0.12)',
                borderLeft: '1px solid rgba(255, 255, 255, 0.12)',
                borderRight: '1px solid rgba(255, 255, 255, 0.12)',
                borderBottom: 'none',
                color: isSelected ? '#ffffff' : '#bbbbbb',
                fontWeight: 'bold',
                fontSize: '11.5px',
                fontFamily: 'Arial, sans-serif',
                cursor: 'pointer'
              }}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* OPTIONS & FILTER TOOLBAR */}
      <div
        style={{
          height: '26px',
          backgroundColor: 'rgba(31, 31, 31, 0.92)',
          borderBottom: '1px solid rgba(255, 255, 255, 0.12)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 8px',
          gap: '8px',
          flexShrink: 0
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          {activeTab === 'Log' && (
            <>
              <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px', color: '#dddddd', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={wordWrap}
                  onChange={e => setWordWrap(e.target.checked)}
                  style={{ accentColor: '#4299ff', cursor: 'pointer', margin: 0 }}
                />
                <span>Word Wrap</span>
              </label>

              <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px', color: '#dddddd', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={autoScroll}
                  onChange={e => setAutoScroll(e.target.checked)}
                  style={{ accentColor: '#4299ff', cursor: 'pointer', margin: 0 }}
                />
                <span>Auto-Scroll</span>
              </label>

              <button
                type="button"
                onClick={() => clearDevConsoleLogs()}
                style={{
                  height: '18px',
                  padding: '0 8px',
                  backgroundColor: 'rgba(55, 55, 55, 0.9)',
                  border: '1px solid rgba(255, 255, 255, 0.2)',
                  color: '#ffffff',
                  fontSize: '10.5px',
                  fontWeight: 'bold',
                  cursor: 'pointer'
                }}
              >
                Clear
              </button>
            </>
          )}

          {activeTab === 'Scripts' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '11px', color: '#bbbbbb' }}>
                Scripts: <strong>{scriptBlocks.length}</strong>
              </span>
              {onReloadMap && (
                <button
                  type="button"
                  onClick={() => {
                    onReloadMap();
                    if (!(activeSession.isMultiplayerPlay && activeSession.p2pManager?.isDedicatedServer && activeSession.isHostAuthority === false)) {
                      pushDevConsoleLog('Scripts reloaded.', 'info', 'server', 'Scripts');
                    }
                  }}
                  style={{
                    height: '18px',
                    padding: '0 8px',
                    backgroundColor: 'rgba(55, 55, 55, 0.9)',
                    border: '1px solid rgba(255, 255, 255, 0.2)',
                    color: '#ffffff',
                    fontSize: '10.5px',
                    fontWeight: 'bold',
                    cursor: 'pointer'
                  }}
                >
                  Reload
                </button>
              )}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          <input
            type="text"
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            placeholder="Search..."
            style={{
              width: '140px',
              height: '18px',
              backgroundColor: 'rgba(12, 12, 12, 0.95)',
              border: '1px solid rgba(255, 255, 255, 0.22)',
              color: '#ffffff',
              fontSize: '11px',
              padding: '0 5px',
              outline: 'none',
              userSelect: 'text'
            }}
          />
        </div>
      </div>

      {/* BODY */}
      <div
        ref={logContainerRef}
        style={{
          flex: 1,
          margin: '5px',
          backgroundColor: 'rgba(12, 12, 12, 0.88)',
          border: '1px solid rgba(255, 255, 255, 0.14)',
          overflowY: 'auto',
          overflowX: wordWrap ? 'hidden' : 'auto',
          padding: '6px',
          userSelect: 'text',
          fontFamily: 'Consolas, "Courier New", monospace',
          fontSize: '12px'
        }}
      >
        {/* LOG TAB */}
        {activeTab === 'Log' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
            {displayedLogs.length === 0 ? (
              <div style={{ color: '#777777', fontStyle: 'italic', padding: '4px' }}>
                No output logs. Type /help for commands.
              </div>
            ) : (
              displayedLogs.map(item => (
                <div
                  key={item.id}
                  style={{
                    color: getLogColor(item.type),
                    whiteSpace: wordWrap ? 'pre-wrap' : 'pre',
                    wordBreak: wordWrap ? 'break-word' : 'normal',
                    lineHeight: '1.35',
                    padding: '1px 2px',
                    fontFamily: 'Consolas, "Courier New", monospace',
                    fontSize: '12px'
                  }}
                >
                  <span style={{ color: '#888888' }}>{item.timestamp}</span>
                  <span
                    style={{
                      color: item.source === 'server' ? '#fbbf24' : '#38bdf8',
                      fontWeight: 'bold'
                    }}
                  >
                    {' '}[{item.source === 'server' ? 'server' : 'client'}]
                  </span>
                  {item.scriptName ? (
                    <span style={{ color: '#94a3b8' }}> [{item.scriptName}]</span>
                  ) : null}
                  <span> -- {item.message}</span>
                </div>
              ))
            )}
          </div>
        )}

        {/* SCRIPTS TAB */}
        {activeTab === 'Scripts' && (
          <div style={{ fontFamily: 'Arial, sans-serif' }}>
            {(() => {
              const filteredScripts = scriptBlocks.filter(
                b => !q || (b.name || 'Script').toLowerCase().includes(q)
              );
              if (filteredScripts.length === 0) {
                return (
                  <div style={{ color: '#888888', padding: '6px', fontStyle: 'italic' }}>
                    No scripts in map.
                  </div>
                );
              }

              const isDedicatedClient = Boolean(
                activeSession.isMultiplayerPlay &&
                  activeSession.p2pManager?.isDedicatedServer &&
                  activeSession.isHostAuthority === false
              );

              return filteredScripts.map(scr => {
                const stat = activeSession.scriptStatsMap?.get(scr.id);
                const hasError = Boolean(stat && stat.errors > 0 && stat.lastError);
                const parentBlock = blocks.find(b => b.id === scr.parentId);
                const locationLabel = parentBlock
                  ? `${parentBlock.name || 'Part'}.${scr.name || 'Script'}`
                  : `${stat?.parentName || scr.parentId || 'Workspace'}.${scr.name || 'Script'}`;
                const computedScope = stat?.scope || classifyScriptExecution(scr, blocks).scope;
                const peerRole = stat?.peerRole || (
                  !activeSession.p2pManager?.serverId
                    ? 'solo'
                    : (isDedicatedClient && computedScope === 'server'
                        ? 'server'
                        : (activeSession.isHostAuthority !== false ? 'host' : 'client'))
                );
                const isProtectedServerScript = Boolean(
                  !scr.source &&
                    ((scr as any).hasServerScript || stat?.hasServerSource || (isDedicatedClient && computedScope === 'server'))
                );
                const sourcePreview = scr.source
                  ? scr.source
                  : isProtectedServerScript
                    ? (stat?.isEmpty
                        ? '-- Script vazio no servidor (0 linhas)'
                        : `-- Código protegido no servidor${typeof stat?.lineCount === 'number' && stat.lineCount > 0 ? ` (${stat.lineCount} linhas)` : ''} — executado no servidor autoritativo`)
                    : '-- Empty';
                const isExpanded = expandedScriptId === scr.id;

                return (
                  <React.Fragment key={scr.id}>
                    <div
                      onClick={() => setExpandedScriptId(prev => (prev === scr.id ? null : scr.id))}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        height: '24px',
                        padding: '0 8px',
                        marginBottom: '2px',
                        backgroundColor: 'rgba(40, 40, 40, 0.78)',
                        borderLeft: `3px solid ${hasError ? '#ff4444' : '#22c55e'}`,
                        borderTop: '1px solid rgba(255,255,255,0.07)',
                        borderRight: '1px solid rgba(255,255,255,0.07)',
                        borderBottom: '1px solid rgba(255,255,255,0.07)',
                        cursor: 'pointer',
                        fontSize: '12px'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', overflow: 'hidden' }}>
                        <span style={{ fontWeight: 'bold', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {locationLabel}
                        </span>
                        <span
                          style={{
                            padding: '1px 5px',
                            fontSize: '10px',
                            fontWeight: 'bold',
                            borderRadius: '2px',
                            backgroundColor: computedScope === 'server' ? 'rgba(245, 158, 11, 0.2)' : 'rgba(56, 189, 248, 0.2)',
                            border: `1px solid ${computedScope === 'server' ? 'rgba(245, 158, 11, 0.5)' : 'rgba(56, 189, 248, 0.5)'}`,
                            color: computedScope === 'server' ? '#fbbf24' : '#38bdf8'
                          }}
                        >
                          {computedScope}
                        </span>
                        <span
                          style={{
                            padding: '1px 5px',
                            fontSize: '10px',
                            fontWeight: 'bold',
                            borderRadius: '2px',
                            backgroundColor: 'rgba(255, 255, 255, 0.08)',
                            border: '1px solid rgba(255, 255, 255, 0.2)',
                            color: '#cbd5e1'
                          }}
                        >
                          {peerRole}
                        </span>
                      </div>
                      <span
                        style={{
                          fontWeight: 'bold',
                          color: hasError ? '#ff4444' : '#4ade80',
                          fontSize: '11px',
                          flexShrink: 0
                        }}
                      >
                        {hasError ? 'Error' : 'OK'} ({stat?.runs ?? 0}x)
                      </span>
                    </div>

                    {isExpanded && (
                      <div
                        style={{
                          backgroundColor: 'rgba(16, 16, 16, 0.95)',
                          border: '1px solid rgba(255,255,255,0.15)',
                          margin: '0 0 6px 8px',
                          padding: '6px 8px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '6px'
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '6px' }}>
                          <button
                            type="button"
                            onClick={() => {
                              const execScope = stat?.scope || classifyScriptExecution(scr, blocks).scope;
                              if (
                                activeSession.isMultiplayerPlay &&
                                activeSession.p2pManager?.isDedicatedServer &&
                                activeSession.isHostAuthority === false &&
                                execScope === 'server'
                              ) {
                                activeSession.p2pManager.sendAdminCommand({
                                  action: 'run_script',
                                  scriptId: scr.id
                                });
                                return;
                              }
                              if (!scr.source) return;
                              runLuaScript(
                                scr.source,
                                blocks,
                                onBlockUpdate,
                                () => {},
                                profile?.displayName || 'Developer',
                                {
                                  getHealth: () => health,
                                  setHealth: (h: number) => setHealth(h),
                                  getWalkSpeed: () => walkSpeedRef.current,
                                  setWalkSpeed: (s: number) => {
                                    walkSpeedRef.current = s;
                                  }
                                },
                                parentBlock || scr,
                                'none'
                              );
                              pushDevConsoleLog(`Ran "${locationLabel}"`, 'info', execScope, scr.name || 'Script');
                            }}
                            style={{
                              padding: '2px 8px',
                              backgroundColor: 'rgba(55, 55, 55, 0.95)',
                              border: '1px solid rgba(255,255,255,0.25)',
                              color: '#ffffff',
                              fontSize: '11px',
                              cursor: 'pointer'
                            }}
                          >
                            Run
                          </button>
                          {isStudioMode && onOpenScriptInStudio && (
                            <button
                              type="button"
                              onClick={() => onOpenScriptInStudio(scr.id)}
                              style={{
                                padding: '2px 8px',
                                backgroundColor: 'rgba(55, 55, 55, 0.95)',
                                border: '1px solid rgba(255,255,255,0.25)',
                                color: '#ffffff',
                                fontSize: '11px',
                                cursor: 'pointer'
                              }}
                            >
                              Edit
                            </button>
                          )}
                        </div>

                        {hasError && stat?.lastError && (
                          <div
                            style={{
                              backgroundColor: 'rgba(220, 38, 38, 0.18)',
                              border: '1px solid #ef4444',
                              color: '#fca5a5',
                              padding: '4px 6px',
                              fontSize: '11px',
                              fontFamily: 'Consolas, monospace'
                            }}
                          >
                            {stat.lastError}
                          </div>
                        )}

                        <pre
                          style={{
                            margin: 0,
                            padding: '6px',
                            backgroundColor: '#09090b',
                            border: '1px solid #27272a',
                            color: isProtectedServerScript ? '#a1a1aa' : '#e4e4e7',
                            fontFamily: 'Consolas, monospace',
                            fontSize: '11px',
                            maxHeight: '120px',
                            overflowY: 'auto',
                            whiteSpace: 'pre-wrap'
                          }}
                        >
                          {sourcePreview}
                        </pre>
                      </div>
                    )}
                  </React.Fragment>
                );
              });
            })()}
          </div>
        )}

        {/* STATS TAB */}
        {activeTab === 'Stats' && (
          <div style={{ fontFamily: 'Arial, sans-serif', display: 'flex', flexDirection: 'column', gap: '2px' }}>
            {[
              { name: 'FPS', value: `${fps}` },
              { name: 'Players', value: `${remotePlayers.length + 1}` },
              { name: 'Parts', value: `${partCount}` },
              { name: 'Scripts', value: `${scriptBlocks.length}` },
              { name: 'Physics Bodies', value: `${physicsBodyCount}` },
              { name: 'Active Timers', value: `${timerCount}` },
              { name: 'Active Tweens', value: `${tweenCount}` },
              { name: 'Active Zones', value: `${zoneCount}` },
              { name: 'Active Sounds', value: `${audioCount}` },
              { name: 'Health', value: `${Math.round(health)}` },
              { name: 'WalkSpeed', value: `${walkSpeedRef.current}` }
            ]
              .filter(row => !q || row.name.toLowerCase().includes(q))
              .map(row => (
                <div
                  key={row.name}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    height: '22px',
                    padding: '0 8px',
                    backgroundColor: 'rgba(38, 38, 38, 0.78)',
                    border: '1px solid rgba(255,255,255,0.08)',
                    fontSize: '12px'
                  }}
                >
                  <span>{row.name}</span>
                  <span style={{ fontFamily: 'Consolas, monospace', fontWeight: 'bold', color: '#4299ff' }}>
                    {row.value}
                  </span>
                </div>
              ))}
          </div>
        )}
      </div>

      {/* COMMAND LINE BAR */}
      {activeTab === 'Log' && (
        <form
          onSubmit={handleCommandExecute}
          style={{
            height: '28px',
            margin: '0 5px 5px 5px',
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            flexShrink: 0
          }}
        >
          <input
            type="text"
            value={commandInput}
            onChange={e => setCommandInput(e.target.value)}
            onKeyDown={e => {
              e.stopPropagation();
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (commandHistory.length === 0) return;
                const nextIdx = historyIndex < 0 ? commandHistory.length - 1 : Math.max(0, historyIndex - 1);
                setHistoryIndex(nextIdx);
                setCommandInput(commandHistory[nextIdx] || '');
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (historyIndex < 0) return;
                const nextIdx = historyIndex + 1;
                if (nextIdx >= commandHistory.length) {
                  setHistoryIndex(-1);
                  setCommandInput('');
                } else {
                  setHistoryIndex(nextIdx);
                  setCommandInput(commandHistory[nextIdx] || '');
                }
              }
            }}
            placeholder="Command (/help) or Lua script..."
            style={{
              flex: 1,
              height: '24px',
              backgroundColor: 'rgba(10, 10, 10, 0.96)',
              border: '1px solid rgba(255, 255, 255, 0.25)',
              color: '#ffffff',
              fontFamily: 'Consolas, "Courier New", monospace',
              fontSize: '12px',
              padding: '0 8px',
              outline: 'none',
              userSelect: 'text'
            }}
          />
          <button
            type="submit"
            style={{
              height: '24px',
              padding: '0 12px',
              backgroundColor: 'rgba(55, 55, 55, 0.95)',
              border: '1px solid rgba(255, 255, 255, 0.25)',
              color: '#ffffff',
              fontWeight: 'bold',
              fontSize: '11px',
              cursor: 'pointer'
            }}
          >
            Run
          </button>
        </form>
      )}

      {/* RESIZE HANDLE */}
      <div
        onMouseDown={e => {
          e.stopPropagation();
          resizeRef.current = {
            active: true,
            startX: e.clientX,
            startY: e.clientY,
            origW: winSize.width,
            origH: winSize.height
          };
        }}
        style={{
          position: 'absolute',
          right: 0,
          bottom: 0,
          width: '12px',
          height: '12px',
          cursor: 'nwse-resize',
          background:
            'linear-gradient(135deg, transparent 50%, rgba(255,255,255,0.35) 50%, rgba(255,255,255,0.35) 65%, transparent 65%, transparent 80%, rgba(255,255,255,0.55) 80%)'
        }}
      />
    </div>
  );
}
