import type { Block } from '../types';
import type { P2PManager } from './p2pService';
import type { ScriptScope, ApiScopeKind } from '../api/scopePolicy';

/**
 * Exata divisão de localidade e modelo de replicação das funções da API nativa Brickla.
 */
export type FunctionLocality =
  | 'local'              // Executa apenas no peer chamador (nunca replica)
  | 'server_replicated'  // Executa apenas no Host (autoridade) e replica para todos os clientes
  | 'shared_read'        // Leitura/cálculo local sobre estado já sincronizado (Host e Client)
  | 'client_bridge';     // Ação/evento local do cliente encaminhado ao Host com validação

export type ReplicationMechanism =
  | 'none'
  | 'BLOCK'
  | 'BLOCK_PATCH'
  | 'BLOCK_XFORM'
  | 'PLAYER_STATE_PATCH'
  | 'REMOTE_PLAYER_ACTION'
  | 'CLIENT_COMMAND'
  | 'NET_MSG'
  | 'SCRIPT_SYNC'
  | 'GUI_SYNC'
  | 'SOUND_SYNC'
  | 'SYNC_LIGHTING'
  | 'SYNC_TEAMS_LIST';

export type ReplicationChannel = 'local' | 'control_reliable' | 'state_unreliable';

export interface FunctionReplicationSpec {
  api: string;
  category:
    | 'Input'
    | 'Mouse'
    | 'Camera'
    | 'Gui'
    | 'World'
    | 'Entity'
    | 'Physics'
    | 'Player'
    | 'Players'
    | 'Teams'
    | 'Lighting'
    | 'Sound'
    | 'Debris'
    | 'Tween'
    | 'Network'
    | 'InitialItems'
    | 'Utility';
  locality: FunctionLocality;
  legacyScope: ApiScopeKind;
  mechanism: ReplicationMechanism;
  channel: ReplicationChannel;
  hostOnlyWrite: boolean;
  contextAware?: boolean;
  description: string;
}

/**
 * Tabela canônica dividindo exatamente cada função da API Brickla:
 * local vs server_replicated vs shared_read vs client_bridge.
 */
export const FUNCTION_LOCALITY_MATRIX: Record<string, FunctionReplicationSpec> = {
  // ---------------- INPUT & MOUSE (100% LOCAL) ----------------
  'Input.isKeyDown': {
    api: 'Input.isKeyDown',
    category: 'Input',
    locality: 'local',
    legacyScope: 'client',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Lê estado local do teclado do peer atual.'
  },
  'Input.isMouseDown': {
    api: 'Input.isMouseDown',
    category: 'Input',
    locality: 'local',
    legacyScope: 'client',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Lê clique local do mouse.'
  },
  'Input.getMousePosition': {
    api: 'Input.getMousePosition',
    category: 'Input',
    locality: 'local',
    legacyScope: 'client',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Posição 2D do ponteiro na tela local.'
  },
  'Input.getMouseHit': {
    api: 'Input.getMouseHit',
    category: 'Input',
    locality: 'local',
    legacyScope: 'client',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Raycast local da câmera até o ponto sob o mouse.'
  },
  'Input.setCursorVisible': {
    api: 'Input.setCursorVisible',
    category: 'Input',
    locality: 'local',
    legacyScope: 'client',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Altera visibilidade do cursor apenas neste cliente.'
  },
  'Input.setMouseLocked': {
    api: 'Input.setMouseLocked',
    category: 'Input',
    locality: 'local',
    legacyScope: 'client',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Trava/destrava pointer lock localmente.'
  },
  'Input.on': {
    api: 'Input.on',
    category: 'Input',
    locality: 'local',
    legacyScope: 'client',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Registra listener local de teclado/mouse (keydown, keyup, mousedown, etc).'
  },
  'Mouse.x': {
    api: 'Mouse.x',
    category: 'Mouse',
    locality: 'local',
    legacyScope: 'client',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Coordenada X local do mouse.'
  },
  'Mouse.y': {
    api: 'Mouse.y',
    category: 'Mouse',
    locality: 'local',
    legacyScope: 'client',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Coordenada Y local do mouse.'
  },
  'Mouse.hit': {
    api: 'Mouse.hit',
    category: 'Mouse',
    locality: 'local',
    legacyScope: 'client',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Ponto 3D local atingido pelo mouse.'
  },

  // ---------------- CAMERA (100% LOCAL) ----------------
  'Camera.setType': {
    api: 'Camera.setType',
    category: 'Camera',
    locality: 'local',
    legacyScope: 'client',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Modo local de câmera (follow, fixed, scriptable).'
  },
  'Camera.setPosition': {
    api: 'Camera.setPosition',
    category: 'Camera',
    locality: 'local',
    legacyScope: 'client',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Define posição da câmera local.'
  },
  'Camera.setRotation': {
    api: 'Camera.setRotation',
    category: 'Camera',
    locality: 'local',
    legacyScope: 'client',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Define rotação da câmera local.'
  },
  'Camera.lookAt': {
    api: 'Camera.lookAt',
    category: 'Camera',
    locality: 'local',
    legacyScope: 'client',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Aponta câmera local para um ponto/entidade.'
  },
  'Camera.shake': {
    api: 'Camera.shake',
    category: 'Camera',
    locality: 'local',
    legacyScope: 'client',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Efeito local de tremor de câmera.'
  },
  'Camera.setFOV': {
    api: 'Camera.setFOV',
    category: 'Camera',
    locality: 'local',
    legacyScope: 'client',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'FOV da câmera local.'
  },
  'Camera.setSubject': {
    api: 'Camera.setSubject',
    category: 'Camera',
    locality: 'local',
    legacyScope: 'client',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Alvo seguido pela câmera local.'
  },

  // ---------------- GUI (LOCAL OU REPLICADO POR CONTEXTO) ----------------
  'Gui.on': {
    api: 'Gui.on',
    category: 'Gui',
    locality: 'local',
    legacyScope: 'client',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Eventos DOM de UI (clique, input, submit) executam localmente no cliente.'
  },
  'Gui.prompt': {
    api: 'Gui.prompt',
    category: 'Gui',
    locality: 'local',
    legacyScope: 'client',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Prompt modal local.'
  },
  'Gui.confirm': {
    api: 'Gui.confirm',
    category: 'Gui',
    locality: 'local',
    legacyScope: 'client',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Diálogo de confirmação local.'
  },
  'Gui.create': {
    api: 'Gui.create',
    category: 'Gui',
    locality: 'server_replicated',
    legacyScope: 'shared',
    mechanism: 'GUI_SYNC',
    channel: 'control_reliable',
    hostOnlyWrite: false,
    contextAware: true,
    description: 'Em script server replica para todos via GUI_SYNC; em GuiScripts é estritamente local.'
  },
  'Gui.setText': {
    api: 'Gui.setText',
    category: 'Gui',
    locality: 'server_replicated',
    legacyScope: 'shared',
    mechanism: 'GUI_SYNC',
    channel: 'control_reliable',
    hostOnlyWrite: false,
    contextAware: true,
    description: 'Atualiza texto; replica via GUI_SYNC se executado em script server.'
  },
  'Gui.setHtml': {
    api: 'Gui.setHtml',
    category: 'Gui',
    locality: 'server_replicated',
    legacyScope: 'shared',
    mechanism: 'GUI_SYNC',
    channel: 'control_reliable',
    hostOnlyWrite: false,
    contextAware: true,
    description: 'Atualiza HTML sanitizado; replica via GUI_SYNC se executado em script server.'
  },
  'Gui.setVisible': {
    api: 'Gui.setVisible',
    category: 'Gui',
    locality: 'server_replicated',
    legacyScope: 'shared',
    mechanism: 'GUI_SYNC',
    channel: 'control_reliable',
    hostOnlyWrite: false,
    contextAware: true,
    description: 'Alterna visibilidade de UI; replica via GUI_SYNC se executado em script server.'
  },
  'Gui.setStyle': {
    api: 'Gui.setStyle',
    category: 'Gui',
    locality: 'server_replicated',
    legacyScope: 'shared',
    mechanism: 'GUI_SYNC',
    channel: 'control_reliable',
    hostOnlyWrite: false,
    contextAware: true,
    description: 'Aplica estilo CSS; replica via GUI_SYNC se executado em script server.'
  },
  'Gui.setValue': {
    api: 'Gui.setValue',
    category: 'Gui',
    locality: 'server_replicated',
    legacyScope: 'shared',
    mechanism: 'GUI_SYNC',
    channel: 'control_reliable',
    hostOnlyWrite: false,
    contextAware: true,
    description: 'Define valor de input UI; replica via GUI_SYNC se executado em script server.'
  },
  'Gui.notify': {
    api: 'Gui.notify',
    category: 'Gui',
    locality: 'server_replicated',
    legacyScope: 'shared',
    mechanism: 'GUI_SYNC',
    channel: 'control_reliable',
    hostOnlyWrite: false,
    contextAware: true,
    description: 'Notificação; em script server replica ao alvo/todos, em client é local.'
  },
  'Gui.sendNotification': {
    api: 'Gui.sendNotification',
    category: 'Gui',
    locality: 'server_replicated',
    legacyScope: 'shared',
    mechanism: 'GUI_SYNC',
    channel: 'control_reliable',
    hostOnlyWrite: false,
    contextAware: true,
    description: 'Notificação nativa; replica quando disparada pelo servidor.'
  },
  'Gui.hint': {
    api: 'Gui.hint',
    category: 'Gui',
    locality: 'server_replicated',
    legacyScope: 'shared',
    mechanism: 'GUI_SYNC',
    channel: 'control_reliable',
    hostOnlyWrite: false,
    contextAware: true,
    description: 'Hint global (server) ou local (GuiScripts).'
  },
  'Gui.announce': {
    api: 'Gui.announce',
    category: 'Gui',
    locality: 'server_replicated',
    legacyScope: 'shared',
    mechanism: 'GUI_SYNC',
    channel: 'control_reliable',
    hostOnlyWrite: false,
    contextAware: true,
    description: 'Anúncio em banner; replica para todos quando executado no servidor.'
  },

  // ---------------- WORLD & ENTITY (HOST AUTHORITATIVE WRITE / SHARED READ) ----------------
  'World.spawn': {
    api: 'World.spawn',
    category: 'World',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'BLOCK',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    contextAware: true,
    description: 'Spawna parte/script no Host e replica via BLOCK/SCRIPT_SYNC (ou local se { localOnly = true }).'
  },
  'World.destroy': {
    api: 'World.destroy',
    category: 'World',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'BLOCK_PATCH',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    contextAware: true,
    description: 'Destrói entidade replicada pelo Host (local se alvo for localOnly).'
  },
  'World.explode': {
    api: 'World.explode',
    category: 'World',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'NET_MSG',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    description: 'Calcula dano/impulso no Host e replica explosão visual/física.'
  },
  'Entity.setProperty': {
    api: 'Entity.setProperty',
    category: 'Entity',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'BLOCK_PATCH',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    contextAware: true,
    description: 'Cor, tamanho, transparência, pinned, solid replicam via BLOCK_PATCH com rev.'
  },
  'Entity.setTransform': {
    api: 'Entity.setTransform',
    category: 'Entity',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'BLOCK_XFORM',
    channel: 'state_unreliable',
    hostOnlyWrite: true,
    contextAware: true,
    description: 'Posição/rotação contínua replica em lote via BLOCK_XFORM + keyframe confiável.'
  },
  'Entity.applyImpulse': {
    api: 'Entity.applyImpulse',
    category: 'Physics',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'PHYSICS_SYNC' as ReplicationMechanism,
    channel: 'state_unreliable',
    hostOnlyWrite: true,
    description: 'Física de corpos dinâmicos roda autoritativamente no Host.'
  },
  'Entity.touch': {
    api: 'Entity.touch',
    category: 'Entity',
    locality: 'client_bridge',
    legacyScope: 'shared',
    mechanism: 'CLIENT_COMMAND',
    channel: 'control_reliable',
    hostOnlyWrite: false,
    description: 'Cliente envia ENTITY_TOUCHED ao Host; listeners server rodam no Host e client localmente.'
  },
  'Entity.click': {
    api: 'Entity.click',
    category: 'Entity',
    locality: 'client_bridge',
    legacyScope: 'shared',
    mechanism: 'CLIENT_COMMAND',
    channel: 'control_reliable',
    hostOnlyWrite: false,
    description: 'Cliente envia ENTITY_CLICK / MOUSEDOWN / MOUSEUP ao Host com check de alcance.'
  },
  'Tween.create': {
    api: 'Tween.create',
    category: 'Tween',
    locality: 'server_replicated',
    legacyScope: 'shared',
    mechanism: 'BLOCK_XFORM',
    channel: 'state_unreliable',
    hostOnlyWrite: false,
    contextAware: true,
    description: 'Tween no Host anima e replica transforms/propriedades; em GuiScripts é local.'
  },
  'World.find': {
    api: 'World.find',
    category: 'World',
    locality: 'shared_read',
    legacyScope: 'shared',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Busca local no grafo de entidades já replicado.'
  },
  'World.findAll': {
    api: 'World.findAll',
    category: 'World',
    locality: 'shared_read',
    legacyScope: 'shared',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Busca múltipla local no grafo replicado.'
  },
  'World.findByTag': {
    api: 'World.findByTag',
    category: 'World',
    locality: 'shared_read',
    legacyScope: 'shared',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Filtra entidades por tag localmente.'
  },
  'World.raycast': {
    api: 'World.raycast',
    category: 'World',
    locality: 'shared_read',
    legacyScope: 'shared',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Raycast espacial local contra a geometria atual.'
  },
  'World.getPartBoundsInBox': {
    api: 'World.getPartBoundsInBox',
    category: 'World',
    locality: 'shared_read',
    legacyScope: 'shared',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Consulta espacial AABB local.'
  },
  'World.getPartBoundsInRadius': {
    api: 'World.getPartBoundsInRadius',
    category: 'World',
    locality: 'shared_read',
    legacyScope: 'shared',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Consulta espacial esférica local.'
  },

  // ---------------- PLAYERS & STATE STORE (HOST AUTHORITATIVE) ----------------
  'Player.host': {
    api: 'Player.host',
    category: 'Players',
    locality: 'shared_read',
    legacyScope: 'shared',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Referência somente-leitura (ou proxy) do anfitrião da partida.'
  },
  'Player.local': {
    api: 'Player.local',
    category: 'Players',
    locality: 'shared_read',
    legacyScope: 'shared',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'No cliente aponta para o jogador local; no servidor aponta para o jogador do evento atual.'
  },
  'Players.getAll': {
    api: 'Players.getAll',
    category: 'Players',
    locality: 'shared_read',
    legacyScope: 'shared',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Lista todos os jogadores ativos sincronizados.'
  },
  'Player.setStat': {
    api: 'Player.setStat',
    category: 'Player',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'PLAYER_STATE_PATCH',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    description: 'Altera leaderstat no PlayerStateStore autoritativo e replica delta.'
  },
  'Player.addStat': {
    api: 'Player.addStat',
    category: 'Player',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'PLAYER_STATE_PATCH',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    description: 'Soma leaderstat no Host e replica via PLAYER_STATE_PATCH.'
  },
  'Player.setTeam': {
    api: 'Player.setTeam',
    category: 'Player',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'PLAYER_STATE_PATCH',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    description: 'Atribui time do jogador no Host.'
  },
  'Player.setHealth': {
    api: 'Player.setHealth',
    category: 'Player',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'PLAYER_STATE_PATCH',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    description: 'Define vida autoritativa no Host.'
  },
  'Player.setMaxHealth': {
    api: 'Player.setMaxHealth',
    category: 'Player',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'PLAYER_STATE_PATCH',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    description: 'Define vida máxima autoritativa no Host.'
  },
  'Player.takeDamage': {
    api: 'Player.takeDamage',
    category: 'Player',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'PLAYER_STATE_PATCH',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    description: 'Aplica dano no Host e replica vida/morte para todos.'
  },
  'Player.heal': {
    api: 'Player.heal',
    category: 'Player',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'PLAYER_STATE_PATCH',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    description: 'Cura vida no Host e replica para todos.'
  },
  'Player.kill': {
    api: 'Player.kill',
    category: 'Player',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'PLAYER_STATE_PATCH',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    description: 'Mata jogador autoritativamente no Host (vida=0).'
  },
  'Player.setSpeed': {
    api: 'Player.setSpeed',
    category: 'Player',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'PLAYER_STATE_PATCH',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    description: 'Altera walkSpeed autoritativo no Host.'
  },
  'Player.setScale': {
    api: 'Player.setScale',
    category: 'Player',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'PLAYER_STATE_PATCH',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    description: 'Altera escala do personagem autoritativamente no Host.'
  },
  'Player.respawn': {
    api: 'Player.respawn',
    category: 'Player',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'REMOTE_PLAYER_ACTION',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    description: 'Solicita respawn autoritativo ao cliente alvo com janela de proteção.'
  },
  'Player.teleport': {
    api: 'Player.teleport',
    category: 'Player',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'REMOTE_PLAYER_ACTION',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    description: 'Teleporta jogador com expectTeleport no anticheat do Host.'
  },

  // ---------------- TEAMS / LIGHTING / SOUND / DEBRIS ----------------
  'Teams.create': {
    api: 'Teams.create',
    category: 'Teams',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'SYNC_TEAMS_LIST',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    description: 'Cria time no Host e sincroniza lista completa.'
  },
  'Teams.remove': {
    api: 'Teams.remove',
    category: 'Teams',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'SYNC_TEAMS_LIST',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    description: 'Remove time no Host e sincroniza.'
  },
  'Team.setScore': {
    api: 'Team.setScore',
    category: 'Teams',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'SYNC_TEAMS_LIST',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    description: 'Define pontuação do time no Host.'
  },
  'Team.addScore': {
    api: 'Team.addScore',
    category: 'Teams',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'SYNC_TEAMS_LIST',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    description: 'Incrementa pontuação do time no Host.'
  },
  'Team.addPlayer': {
    api: 'Team.addPlayer',
    category: 'Teams',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'PLAYER_STATE_PATCH',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    description: 'Move jogador para o time via PlayerStateStore.'
  },
  'Team.removePlayer': {
    api: 'Team.removePlayer',
    category: 'Teams',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'PLAYER_STATE_PATCH',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    description: 'Remove jogador do time via PlayerStateStore.'
  },
  'Lighting.set': {
    api: 'Lighting.set',
    category: 'Lighting',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'SYNC_LIGHTING',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    description: 'Altera iluminação/neblina/horário no Host e sincroniza.'
  },
  'Sound.play': {
    api: 'Sound.play',
    category: 'Sound',
    locality: 'server_replicated',
    legacyScope: 'shared',
    mechanism: 'SOUND_SYNC',
    channel: 'control_reliable',
    hostOnlyWrite: false,
    contextAware: true,
    description: 'Em script server replica áudio para todos via SOUND_SYNC; em GuiScripts toca só localmente.'
  },
  'Debris.addItem': {
    api: 'Debris.addItem',
    category: 'Debris',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'BLOCK_PATCH',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    contextAware: true,
    description: 'Agenda remoção automática replicada (ou local em localOnly).'
  },

  // ---------------- NETWORK BRIDGE ----------------
  'Network.toServer': {
    api: 'Network.toServer',
    category: 'Network',
    locality: 'client_bridge',
    legacyScope: 'client',
    mechanism: 'NET_MSG',
    channel: 'control_reliable',
    hostOnlyWrite: false,
    description: 'Envia evento nomeado do Cliente para listeners Network.onServer no Host.'
  },
  'Network.onServer': {
    api: 'Network.onServer',
    category: 'Network',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'NET_MSG',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    description: 'Recebe no Host mensagens Network.toServer com remetente verificado.'
  },
  'Network.toClient': {
    api: 'Network.toClient',
    category: 'Network',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'NET_MSG',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    description: 'Host envia evento direcionado para um jogador específico.'
  },
  'Network.toAll': {
    api: 'Network.toAll',
    category: 'Network',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'NET_MSG',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    description: 'Host transmite evento para todos os clientes + loopback local.'
  },
  'Network.toOthers': {
    api: 'Network.toOthers',
    category: 'Network',
    locality: 'server_replicated',
    legacyScope: 'server',
    mechanism: 'NET_MSG',
    channel: 'control_reliable',
    hostOnlyWrite: true,
    description: 'Host transmite evento para todos os outros clientes.'
  },
  'Network.onClient': {
    api: 'Network.onClient',
    category: 'Network',
    locality: 'client_bridge',
    legacyScope: 'client',
    mechanism: 'NET_MSG',
    channel: 'control_reliable',
    hostOnlyWrite: false,
    description: 'Cliente escuta eventos toClient/toAll/toOthers vindos do Host.'
  },
  'Network.ask': {
    api: 'Network.ask',
    category: 'Network',
    locality: 'client_bridge',
    legacyScope: 'client',
    mechanism: 'NET_MSG',
    channel: 'control_reliable',
    hostOnlyWrite: false,
    description: 'Requisição Cliente -> Host com retorno assíncrono via __brk.req/__brk.res.'
  },
  'Network.send': {
    api: 'Network.send',
    category: 'Network',
    locality: 'client_bridge',
    legacyScope: 'shared',
    mechanism: 'NET_MSG',
    channel: 'control_reliable',
    hostOnlyWrite: false,
    description: 'Canal legado broadcast; prefira Network.toServer/toClient/toAll.'
  },
  'Network.on': {
    api: 'Network.on',
    category: 'Network',
    locality: 'client_bridge',
    legacyScope: 'shared',
    mechanism: 'NET_MSG',
    channel: 'control_reliable',
    hostOnlyWrite: false,
    description: 'Listener legado bidirecional.'
  },
  'Network.handle': {
    api: 'Network.handle',
    category: 'Network',
    locality: 'client_bridge',
    legacyScope: 'shared',
    mechanism: 'NET_MSG',
    channel: 'control_reliable',
    hostOnlyWrite: false,
    description: 'Handler legado.'
  },
  'Network.invoke': {
    api: 'Network.invoke',
    category: 'Network',
    locality: 'shared_read',
    legacyScope: 'shared',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Invoca handler registrado localmente.'
  },
  'Network.request': {
    api: 'Network.request',
    category: 'Network',
    locality: 'client_bridge',
    legacyScope: 'shared',
    mechanism: 'NET_MSG',
    channel: 'control_reliable',
    hostOnlyWrite: false,
    description: 'Alias de requisição cliente-servidor.'
  },

  // ---------------- UTILITY / INITIAL ITEMS ----------------
  'InitialItems.find': {
    api: 'InitialItems.find',
    category: 'InitialItems',
    locality: 'shared_read',
    legacyScope: 'shared',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Consulta itens iniciais replicados.'
  },
  'vec3': {
    api: 'vec3',
    category: 'Utility',
    locality: 'shared_read',
    legacyScope: 'shared',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Tipo matemático local.'
  },
  'color': {
    api: 'color',
    category: 'Utility',
    locality: 'shared_read',
    legacyScope: 'shared',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Construtor de cor local.'
  },
  'JSON.encode': {
    api: 'JSON.encode',
    category: 'Utility',
    locality: 'shared_read',
    legacyScope: 'shared',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Serialização JSON local.'
  },
  'Debug.log': {
    api: 'Debug.log',
    category: 'Utility',
    locality: 'shared_read',
    legacyScope: 'shared',
    mechanism: 'none',
    channel: 'local',
    hostOnlyWrite: false,
    description: 'Log local no DeveloperConsole etiquetado com o escopo atual.'
  }
};

export interface ScriptExecutionClassification {
  scope: ScriptScope;
  hasHtml: boolean;
  reason: string;
}

export interface ScriptExecutionPlan extends ScriptExecutionClassification {
  shouldRunAtStartup: boolean;
  runLuaLocally: boolean;
  mountHtmlLocally: boolean;
  replicateClientScript: boolean;
  replicateServerHtml: boolean;
}

export interface ReplicatedClientScriptPayload {
  block: Block;
  rev: number;
  sourceHash: string;
  parentId?: string;
}

export interface ScriptHtmlMountRecord {
  scriptId: string;
  html: string;
  rev: number;
}

export type ScriptSyncPacket =
  | {
      op: 'UPSERT_CLIENT_SCRIPT';
      rev: number;
      hostEpoch: number;
      script: ReplicatedClientScriptPayload;
    }
  | {
      op: 'REMOVE_SCRIPT';
      rev: number;
      hostEpoch: number;
      scriptId: string;
    }
  | {
      op: 'MOUNT_HTML';
      rev: number;
      hostEpoch: number;
      mount: ScriptHtmlMountRecord;
    }
  | {
      op: 'UNMOUNT_HTML';
      rev: number;
      hostEpoch: number;
      scriptId: string;
    };

export interface ScriptReplicationSnapshot {
  hostEpoch: number;
  revCounter: number;
  clientScripts: ReplicatedClientScriptPayload[];
  htmlMounts: ScriptHtmlMountRecord[];
  trackedScripts: Array<{
    id: string;
    name: string;
    parentId?: string;
    scope: ScriptScope;
    rev: number;
    hasHtml: boolean;
    disabled: boolean;
    sourceHash: string;
  }>;
}

export interface ScriptReplicationHandlers {
  onRunClientScript?: (block: Block, source: string) => void;
  onMountHtml?: (scriptId: string, html: string) => void;
  onUnmountHtml?: (scriptId: string) => void;
  onSyncWorldBlock?: (action: 'add' | 'update' | 'delete', block: Block) => void;
}

interface TrackedScriptEntry {
  id: string;
  name: string;
  parentId?: string;
  scope: ScriptScope;
  reason: string;
  rev: number;
  hasHtml: boolean;
  disabled: boolean;
  sourceHash: string;
  block?: Block;
  html?: string;
}

const hashString = (input: string): string => {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
};

export const classifyScriptBlock = (
  scriptBlock: Block | undefined,
  allBlocks: Block[],
  source?: string
): ScriptExecutionClassification => {
  const src = source ?? scriptBlock?.source ?? '';
  const hasHtml = Boolean(src && /@HTML(?:\.func)?/i.test(src));

  let currParent: string | undefined | null = scriptBlock?.parentId;
  let guard = 0;
  while (currParent && guard < 25) {
    if (currParent === 'GuiScripts') {
      return {
        scope: 'client',
        hasHtml,
        reason: 'Descendente de GuiScripts (escopo client-side).'
      };
    }
    if (currParent === 'InitialScripts' || currParent === 'InitialItems' || currParent === 'Workspace') {
      return {
        scope: 'server',
        hasHtml,
        reason: `Container ${currParent} (escopo autoritativo server-side).`
      };
    }
    const parentBlk = allBlocks.find(b => b.id === currParent);
    if (!parentBlk) break;
    currParent = parentBlk.parentId;
    guard++;
  }

  return {
    scope: 'server',
    hasHtml,
    reason: scriptBlock?.parentId
      ? 'Script de objeto do mundo (escopo autoritativo server-side).'
      : 'Script global / Workspace (escopo autoritativo server-side).'
  };
};

export const computeShouldRunAtStartup = (
  scriptBlock: Block | undefined,
  allBlocks: Block[],
  source?: string
): boolean => {
  const src = (source ?? scriptBlock?.source ?? '').trim();
  if (!src) return false;
  if (/@HTML(?:\.func)?/i.test(src)) return true;

  const isScriptType = scriptBlock?.type === 'Script';
  let currParent: string | undefined | null = scriptBlock?.parentId;
  if (isScriptType && (!currParent || currParent === 'GuiScripts' || currParent === 'InitialScripts' || currParent === 'Workspace')) {
    return true;
  }

  if (isScriptType) {
    let guard = 0;
    let onlyFolderAncestors = true;
    while (currParent && guard < 25) {
      if (currParent === 'GuiScripts' || currParent === 'InitialScripts') {
        return true;
      }
      if (currParent === 'Workspace') {
        if (onlyFolderAncestors) return true;
        break;
      }
      const parentBlk = allBlocks.find(b => b.id === currParent);
      if (!parentBlk) break;
      if (parentBlk.type !== 'Folder') {
        onlyFolderAncestors = false;
      }
      currParent = parentBlk.parentId;
      guard++;
    }
    if (onlyFolderAncestors && !currParent) {
      return true;
    }
  }

  return /(?:[:.]on\s*\(|[:.]connect\s*\(|[:.]once\s*\(|\.(?:Touched|Activated|Equipped|Unequipped|Deactivated|Dropped|Changed|ChildAdded|ChildRemoved|Heartbeat|RenderStepped|Stepped)\s*[:.]|setInterval\s*\(|setTimeout\s*\(|delay\s*\(|wait\s*\(|spawn\s*\(|coroutine\.|Tween[.:]|Sound[.:]|Teams[.:]|Debris[.:]|World[.:]|Input[.:]|Players[.:]|Network[.:]|Lighting[.:]|Gui[.:]|Camera[.:]|InitialItems[.:]|bindToRender|Heartbeat|RenderStepped|Mouse\.|while\s+(?:true|1)\b|repeat\b)/i.test(src);
};

export class ScriptReplicationService {
  private p2p: P2PManager | null = null;
  private handlers: ScriptReplicationHandlers = {};
  private revCounter: number = 0;
  private trackedScripts: Map<string, TrackedScriptEntry> = new Map();
  private runtimeClientScripts: Map<string, ReplicatedClientScriptPayload> = new Map();
  private htmlMounts: Map<string, ScriptHtmlMountRecord> = new Map();
  private executedClientHashes: Map<string, string> = new Map();

  // ---------------- 1. POLÍTICA DE FUNÇÕES & LOCALIDADE ----------------

  public getFunctionSpec(apiName: string): FunctionReplicationSpec | undefined {
    return FUNCTION_LOCALITY_MATRIX[apiName];
  }

  public getFunctionMatrix(): FunctionReplicationSpec[] {
    return Object.values(FUNCTION_LOCALITY_MATRIX);
  }

  public isLocalOnlyFunction(apiName: string, currentScriptScope?: ScriptScope): boolean {
    const spec = FUNCTION_LOCALITY_MATRIX[apiName];
    if (!spec) return false;
    if (spec.locality === 'local') return true;
    if (spec.contextAware && currentScriptScope === 'client') return true;
    return false;
  }

  public isServerReplicatedFunction(apiName: string, currentScriptScope?: ScriptScope): boolean {
    const spec = FUNCTION_LOCALITY_MATRIX[apiName];
    if (!spec) return false;
    if (spec.locality === 'server_replicated') {
      if (spec.contextAware && currentScriptScope === 'client') return false;
      return true;
    }
    return false;
  }

  public getLocalityBreakdown(): Record<FunctionLocality, FunctionReplicationSpec[]> {
    const out: Record<FunctionLocality, FunctionReplicationSpec[]> = {
      local: [],
      server_replicated: [],
      shared_read: [],
      client_bridge: []
    };
    Object.values(FUNCTION_LOCALITY_MATRIX).forEach(spec => {
      out[spec.locality].push(spec);
    });
    return out;
  }

  public buildLegacyApiScopeMap(): Record<string, ApiScopeKind> {
    const out: Record<string, ApiScopeKind> = {};
    Object.values(FUNCTION_LOCALITY_MATRIX).forEach(spec => {
      out[spec.api] = spec.legacyScope;
    });
    return out;
  }

  // ---------------- 2. CONEXÃO COM O P2P PADRÃO ----------------

  public attachP2P(p2p: P2PManager, handlers: ScriptReplicationHandlers = {}) {
    this.p2p = p2p;
    this.handlers = handlers;
  }

  public setHandlers(handlers: ScriptReplicationHandlers) {
    this.handlers = { ...this.handlers, ...handlers };
  }

  public detachP2P() {
    this.p2p = null;
  }

  public isAttached(): boolean {
    return Boolean(this.p2p);
  }

  public isHostAuthority(): boolean {
    if (!this.p2p || !this.p2p.serverId) return true;
    return Boolean(this.p2p.isHost);
  }

  public getPeerRole(): 'host' | 'client' | 'solo' {
    if (!this.p2p || !this.p2p.serverId) return 'solo';
    return this.p2p.isHost ? 'host' : 'client';
  }

  public reset() {
    this.revCounter = 0;
    this.trackedScripts.clear();
    this.runtimeClientScripts.clear();
    this.htmlMounts.clear();
    this.executedClientHashes.clear();
  }

  // ---------------- 3. PLANEJAMENTO & CLASSIFICAÇÃO DE EXECUÇÃO ----------------

  public planScriptExecution(
    scriptBlock: Block | undefined,
    allBlocks: Block[],
    source?: string,
    overrideHostAuthority?: boolean
  ): ScriptExecutionPlan {
    const src = source ?? scriptBlock?.source ?? '';
    const classification = classifyScriptBlock(scriptBlock, allBlocks, src);
    const shouldRunAtStartup = computeShouldRunAtStartup(scriptBlock, allBlocks, src);
    const isHost = overrideHostAuthority ?? this.isHostAuthority();
    const isDisabled = Boolean((scriptBlock as any)?.disabled || (scriptBlock as any)?.enabled === false);

    if (isDisabled) {
      return {
        ...classification,
        shouldRunAtStartup,
        runLuaLocally: false,
        mountHtmlLocally: false,
        replicateClientScript: false,
        replicateServerHtml: false
      };
    }

    if (classification.scope === 'server') {
      return {
        ...classification,
        shouldRunAtStartup,
        runLuaLocally: isHost,
        mountHtmlLocally: classification.hasHtml,
        replicateClientScript: false,
        replicateServerHtml: isHost && classification.hasHtml
      };
    }

    // Scope 'client' (GuiScripts)
    return {
      ...classification,
      shouldRunAtStartup,
      runLuaLocally: true,
      mountHtmlLocally: classification.hasHtml,
      replicateClientScript: isHost && !Boolean((scriptBlock as any)?.localOnly),
      replicateServerHtml: false
    };
  }

  // ---------------- 4. PUBLICAÇÃO E REPLICAÇÃO VIA P2P ----------------

  private nextRev(): number {
    this.revCounter += 1;
    return this.revCounter;
  }

  private getHostEpoch(): number {
    return this.p2p?.currentHostEpoch || 1;
  }

  public stripSourceIfServer(block: Block, allBlocks: Block[]): Block {
    if (!block || (block.type !== 'Script' && !block.source)) return block;
    const { scope } = classifyScriptBlock(block, allBlocks, block.source || '');
    if (scope === 'server' && block.source) {
      return { ...block, source: '', hasServerScript: true };
    }
    return block;
  }

  public registerScript(
    scriptBlock: Block,
    allBlocks: Block[],
    sourceOverride?: string,
    opts?: { runtimeSpawn?: boolean; extractedHtml?: string }
  ): TrackedScriptEntry {
    const src = sourceOverride ?? scriptBlock.source ?? '';
    const cls = classifyScriptBlock(scriptBlock, allBlocks, src);
    const rev = this.nextRev();
    const srcHash = hashString(src);
    const disabled = Boolean((scriptBlock as any).disabled || (scriptBlock as any).enabled === false);

    const entry: TrackedScriptEntry = {
      id: scriptBlock.id,
      name: scriptBlock.name || 'Script',
      parentId: scriptBlock.parentId,
      scope: cls.scope,
      reason: cls.reason,
      rev,
      hasHtml: cls.hasHtml,
      disabled,
      sourceHash: srcHash,
      block: cls.scope === 'client' ? { ...scriptBlock, source: src } : undefined,
      html: opts?.extractedHtml
    };
    this.trackedScripts.set(scriptBlock.id, entry);

    if (cls.scope === 'client') {
      const existingExecHash = this.executedClientHashes.get(scriptBlock.id);
      if (existingExecHash !== srcHash) {
        this.executedClientHashes.set(scriptBlock.id, srcHash);
      }

      if (this.isHostAuthority() && opts?.runtimeSpawn && !Boolean((scriptBlock as any).localOnly) && !disabled) {
        const payload: ReplicatedClientScriptPayload = {
          block: { ...scriptBlock, source: src },
          rev,
          sourceHash: srcHash,
          parentId: scriptBlock.parentId
        };
        this.runtimeClientScripts.set(scriptBlock.id, payload);
        this.emitPacket({
          op: 'UPSERT_CLIENT_SCRIPT',
          rev,
          hostEpoch: this.getHostEpoch(),
          script: payload
        });
      }
    }

    if (opts?.extractedHtml) {
      this.publishHtmlMount(scriptBlock.id, opts.extractedHtml, cls.scope === 'server');
    }

    return entry;
  }

  public markClientScriptExecuted(scriptId: string, source: string): boolean {
    if (!scriptId) return true;
    const h = hashString(source || '');
    const prev = this.executedClientHashes.get(scriptId);
    if (prev === h) return false;
    this.executedClientHashes.set(scriptId, h);
    return true;
  }

  public clearClientExecutionHistory(scriptId?: string) {
    if (scriptId) {
      this.executedClientHashes.delete(scriptId);
    } else {
      this.executedClientHashes.clear();
    }
  }

  public publishHtmlMount(scriptId: string, html: string, replicateToClients = false) {
    if (!scriptId || !html) return;
    const rev = this.nextRev();
    const mount: ScriptHtmlMountRecord = { scriptId, html, rev };
    this.htmlMounts.set(scriptId, mount);

    if (replicateToClients && this.isHostAuthority() && this.p2p?.serverId) {
      this.emitPacket({
        op: 'MOUNT_HTML',
        rev,
        hostEpoch: this.getHostEpoch(),
        mount
      });
    }
  }

  public handleScriptRemovedOrDisabled(scriptId: string, replicate = true) {
    if (!scriptId) return;
    const rev = this.nextRev();
    const hadMount = this.htmlMounts.has(scriptId);
    this.trackedScripts.delete(scriptId);
    this.runtimeClientScripts.delete(scriptId);
    this.htmlMounts.delete(scriptId);
    this.executedClientHashes.delete(scriptId);

    if (hadMount) {
      this.handlers.onUnmountHtml?.(scriptId);
    }

    if (replicate && this.isHostAuthority() && this.p2p?.serverId) {
      this.emitPacket({
        op: 'REMOVE_SCRIPT',
        rev,
        hostEpoch: this.getHostEpoch(),
        scriptId
      });
    }
  }

  private emitPacket(packet: ScriptSyncPacket, targetUid?: string) {
    if (!this.p2p || !this.p2p.isHost || !this.p2p.serverId) return;
    this.p2p.sendScriptSync(packet, targetUid);
  }

  // ---------------- 5. SNAPSHOT (INIT) & RECEPÇÃO NO CLIENTE ----------------

  public getSnapshot(): ScriptReplicationSnapshot {
    const tracked = Array.from(this.trackedScripts.values()).map(e => ({
      id: e.id,
      name: e.name,
      parentId: e.parentId,
      scope: e.scope,
      rev: e.rev,
      hasHtml: e.hasHtml,
      disabled: e.disabled,
      sourceHash: e.sourceHash
    }));

    return {
      hostEpoch: this.getHostEpoch(),
      revCounter: this.revCounter,
      clientScripts: Array.from(this.runtimeClientScripts.values()),
      htmlMounts: Array.from(this.htmlMounts.values()),
      trackedScripts: tracked
    };
  }

  public applySnapshot(snapshot: ScriptReplicationSnapshot | undefined) {
    if (!snapshot) return;
    if (typeof snapshot.revCounter === 'number' && snapshot.revCounter > this.revCounter) {
      this.revCounter = snapshot.revCounter;
    }

    if (Array.isArray(snapshot.htmlMounts)) {
      snapshot.htmlMounts.forEach(m => {
        if (!m?.scriptId || !m.html) return;
        this.htmlMounts.set(m.scriptId, m);
        this.handlers.onMountHtml?.(m.scriptId, m.html);
      });
    }

    if (Array.isArray(snapshot.clientScripts)) {
      snapshot.clientScripts.forEach(cs => {
        this.applyReplicatedClientScript(cs);
      });
    }
  }

  public handleIncomingSync(packet: ScriptSyncPacket | undefined, _senderUid?: string) {
    if (!packet || this.isHostAuthority()) return;
    if (typeof packet.rev === 'number' && packet.rev > this.revCounter) {
      this.revCounter = packet.rev;
    }

    if (packet.op === 'UPSERT_CLIENT_SCRIPT' && packet.script) {
      this.applyReplicatedClientScript(packet.script);
      return;
    }

    if (packet.op === 'REMOVE_SCRIPT' && packet.scriptId) {
      this.trackedScripts.delete(packet.scriptId);
      this.runtimeClientScripts.delete(packet.scriptId);
      this.htmlMounts.delete(packet.scriptId);
      this.executedClientHashes.delete(packet.scriptId);
      this.handlers.onUnmountHtml?.(packet.scriptId);
      return;
    }

    if (packet.op === 'MOUNT_HTML' && packet.mount?.scriptId && packet.mount?.html) {
      this.htmlMounts.set(packet.mount.scriptId, packet.mount);
      this.handlers.onMountHtml?.(packet.mount.scriptId, packet.mount.html);
      return;
    }

    if (packet.op === 'UNMOUNT_HTML' && packet.scriptId) {
      this.htmlMounts.delete(packet.scriptId);
      this.handlers.onUnmountHtml?.(packet.scriptId);
    }
  }

  public handleIncomingBlockChange(action: 'add' | 'update' | 'delete', block: Block, allBlocks: Block[]) {
    if (!block || (block.type !== 'Script' && !block.source)) return;
    if (action === 'delete') {
      this.handleScriptRemovedOrDisabled(block.id, false);
      return;
    }
    const { scope } = classifyScriptBlock(block, allBlocks, block.source || '');
    if (scope === 'client' && block.source && !this.isHostAuthority()) {
      const disabled = Boolean((block as any).disabled || (block as any).enabled === false);
      if (disabled) {
        this.handleScriptRemovedOrDisabled(block.id, false);
        return;
      }
      if (this.markClientScriptExecuted(block.id, block.source)) {
        this.handlers.onRunClientScript?.(block, block.source);
      }
    }
  }

  private applyReplicatedClientScript(payload: ReplicatedClientScriptPayload) {
    const blk = payload?.block;
    if (!blk || !blk.id || !blk.source) return;
    const disabled = Boolean((blk as any).disabled || (blk as any).enabled === false);
    if (disabled) return;

    this.runtimeClientScripts.set(blk.id, payload);
    this.trackedScripts.set(blk.id, {
      id: blk.id,
      name: blk.name || 'Script',
      parentId: blk.parentId,
      scope: 'client',
      reason: 'Replicado pelo Host para execução local (GuiScripts).',
      rev: payload.rev,
      hasHtml: /@HTML(?:\.func)?/i.test(blk.source),
      disabled: false,
      sourceHash: payload.sourceHash,
      block: blk
    });

    this.handlers.onSyncWorldBlock?.('add', blk);
    if (this.markClientScriptExecuted(blk.id, blk.source)) {
      this.handlers.onRunClientScript?.(blk, blk.source);
    }
  }

  // ---------------- 6. MIGRAÇÃO DE HOST & DIAGNÓSTICO ----------------

  public onHostMigrated(isMeHostNow: boolean, allBlocks: Block[]) {
    if (!isMeHostNow) return;
    allBlocks.forEach(b => {
      if (b.type === 'Script' || b.source) {
        const cls = classifyScriptBlock(b, allBlocks, b.source || '');
        if (!this.trackedScripts.has(b.id)) {
          this.trackedScripts.set(b.id, {
            id: b.id,
            name: b.name || 'Script',
            parentId: b.parentId,
            scope: cls.scope,
            reason: cls.reason,
            rev: this.nextRev(),
            hasHtml: cls.hasHtml,
            disabled: Boolean((b as any).disabled || (b as any).enabled === false),
            sourceHash: hashString(b.source || '')
          });
        }
      }
    });
  }

  public getDiagnostics(allBlocks: Block[] = []) {
    const breakdown = this.getLocalityBreakdown();
    const scripts = allBlocks
      .filter(b => b.type === 'Script' || Boolean(b.source))
      .map(b => {
        const tracked = this.trackedScripts.get(b.id);
        const cls = classifyScriptBlock(b, allBlocks, b.source || '');
        return {
          id: b.id,
          name: b.name || 'Script',
          parentId: b.parentId || 'Workspace',
          scope: tracked?.scope || cls.scope,
          hasHtml: tracked?.hasHtml ?? cls.hasHtml,
          reason: tracked?.reason || cls.reason,
          rev: tracked?.rev ?? 0,
          replicatedRuntime: this.runtimeClientScripts.has(b.id)
        };
      });

    return {
      peerRole: this.getPeerRole(),
      p2pAttached: this.isAttached(),
      hostEpoch: this.getHostEpoch(),
      revCounter: this.revCounter,
      trackedCount: this.trackedScripts.size,
      runtimeClientScriptsCount: this.runtimeClientScripts.size,
      htmlMountsCount: this.htmlMounts.size,
      functionCounts: {
        local: breakdown.local.length,
        server_replicated: breakdown.server_replicated.length,
        shared_read: breakdown.shared_read.length,
        client_bridge: breakdown.client_bridge.length
      },
      scripts
    };
  }
}

export const scriptReplicationService = new ScriptReplicationService();
