import { useState, useEffect, useRef, useMemo } from 'react';
import { db } from '../firebase';
import {
  collection,
  addDoc,
  query,
  where,
  onSnapshot,
  doc,
  updateDoc,
  arrayUnion,
  runTransaction,
  deleteDoc,
  setDoc,
  orderBy,
  limit,
} from 'firebase/firestore';
import { UserProfile, Game, UploadedAsset, UploadedAssetType, Asset, buildHatMannequinAvatar, buildShirtV2MannequinAvatar } from '../types';
import {
  Upload,
  CheckCircle2,
  AlertCircle,
  Plus,
  ImageIcon,
  Music,
  Box,
  Play,
  Pause,
  Copy,
  Check,
  Search,
  Trash2,
  FileAudio,
  FileBox,
  Volume2,
  ExternalLink,
  ShieldCheck,
  FolderOpen,
  Settings,
  X,
  Edit3,
  Gamepad2,
  Shirt,
  Smile,
  ChevronDown,
  Download,
} from 'lucide-react';
import { useNavigate, Navigate, useSearchParams, useLocation } from 'react-router-dom';
import { isRunningInPwa } from '../hooks/usePWAInstall';
import { uploadToCloudinary } from '../services/cloudinary';
import { checkImageSafety } from '../services/nsfwService';
import {
  validateItemName,
  getGameThumbnail,
  GAME_COVER_PLACEHOLDERS,
  filterBadWords,
  filterTextRemote,
  formatParts,
} from '../utils';
import { useLanguage } from '../contexts/LanguageContext';
import { Avatar3D } from './Avatar3D';
import { Model3DViewer } from './Model3DViewer';
import { isShirtTemplateSize, generateShirtTemplateDataUrl } from '../utils/shirtTemplate';
import { generateAndUploadAssetThumbnail } from '../services/thumbnailService';

// Launch game in Studio
const editNativeGameInStudio = (game: Game, _userId?: string) => {
  try {
    localStorage.setItem(
      'brickla_loading_game',
      JSON.stringify({
        id: game.id,
        sequentialId: game.sequentialId,
        title: game.title,
        creator: game.creator,
        creatorId: game.creatorId,
      })
    );
  } catch (e) {}
  const gameId = game.sequentialId || game.id;
  const isMobilePath = typeof window !== 'undefined' && window.location.pathname.startsWith('/m/');
  const playUrl = `${isMobilePath ? '/m' : ''}/play/${gameId}?mode=edit${isMobilePath ? '&mobile=1' : ''}`;
  if (isMobilePath || isRunningInPwa()) {
    window.location.assign(playUrl);
    return;
  }
  const windowFeatures =
    'width=1280,height=720,resizable=yes,scrollbars=no,status=no,toolbar=no,menubar=no,location=no';
  const winName = `brickla_studio_${gameId}`;
  const newWin = window.open(playUrl, winName, windowFeatures);
  if (!newWin || newWin.closed || typeof newWin.closed === 'undefined') {
    const tabWin = window.open(playUrl, '_blank');
    if (!tabWin || tabWin.closed || typeof tabWin.closed === 'undefined') {
      window.location.href = playUrl;
    }
  } else {
    newWin.focus();
  }
};

const CATALOG_PLACEHOLDER_IMAGE =
  'https://res.cloudinary.com/dpa0gyvup/image/upload/v1780000087/exampleunkown_q1ne2w.png';

// Date formatter matching the screenshot format: MM/DD/YYYY
const formatDevelopDate = (dateVal?: string | number | null): string => {
  if (!dateVal) {
    const now = new Date();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    return `${mm}/${dd}/${now.getFullYear()}`;
  }
  try {
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) {
      const now = new Date();
      return `${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')}/${now.getFullYear()}`;
    }
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${mm}/${dd}/${d.getFullYear()}`;
  } catch {
    return '10/27/2026';
  }
};

// Category ID definitions
type CreationCategory = 'places' | 'hats' | 'tshirts' | 'shirts' | 'faces' | 'audio' | 'decals' | 'models';

interface CategoryConfig {
  id: CreationCategory;
  ptLabel: string;
  enLabel: string;
  staffOnly: boolean;
}

const CATEGORIES: CategoryConfig[] = [
  { id: 'places', ptLabel: 'Mapas', enLabel: 'Places', staffOnly: false },
  { id: 'hats', ptLabel: 'Chapéus', enLabel: 'Hats', staffOnly: false },
  { id: 'shirts', ptLabel: 'Camisas', enLabel: 'Shirts', staffOnly: false },
  { id: 'tshirts', ptLabel: 'T-Shirts', enLabel: 'T-Shirts', staffOnly: false },
  { id: 'faces', ptLabel: 'Rostos', enLabel: 'Faces', staffOnly: false },
  { id: 'audio', ptLabel: 'Áudios', enLabel: 'Audio', staffOnly: true },
  { id: 'decals', ptLabel: 'Imagens', enLabel: 'Decals', staffOnly: false },
  { id: 'models', ptLabel: 'Modelos', enLabel: 'Models', staffOnly: true },
];

export function CreateAssetsPage({ profile }: { profile: UserProfile | null }) {
  const { language } = useLanguage();
  const navigate = useNavigate();
  const location = useLocation();
  const isMobileRoute = location.pathname.startsWith('/m/');
  const routePrefix = isMobileRoute ? '/m' : '';
  const [searchParams, setSearchParams] = useSearchParams();

  if (!profile) {
    return <Navigate to={`${routePrefix}/login`} replace />;
  }

  const isStaff =
    !!profile.isAdmin || ['co', 'dev', 'mod'].includes(profile.role || '');

  // Main navigation tab: "creations" (Minhas Criações) vs "library" (Biblioteca)
  const [activeMainTab, setActiveMainTab] = useState<'creations' | 'library'>(
    searchParams.get('view') === 'library' ? 'library' : 'creations'
  );

  // Active category in sidebar
  const rawTab = (searchParams.get('tab') || 'places') as CreationCategory;
  const initialCategory: CreationCategory =
    !isStaff && ['audio', 'models'].includes(rawTab)
      ? 'places'
      : (rawTab || 'places');

  const [currentCategory, setCurrentCategory] = useState<CreationCategory>(initialCategory);

  // Keep URL in sync
  const handleSelectCategory = (catId: CreationCategory) => {
    setActiveMainTab('creations');
    setCurrentCategory(catId);
    setSearchParams({ tab: catId });
    setFormError('');
    setFormSuccess('');
  };

  const handleSelectMainTab = (tab: 'creations' | 'library') => {
    setActiveMainTab(tab);
    if (tab === 'library') {
      setSearchParams({ view: 'library' });
    } else {
      setSearchParams({ tab: currentCategory });
    }
  };

  // Filter categories based on user role:
  // For staff: Mapas, Chapeis, Camisas, Rostos, Audios, Imagens, Modelos
  // For common user: Mapas, Chapeis, Camisas, Rostos, Imagens
  const visibleCategories = CATEGORIES.filter((c) => !c.staffOnly || isStaff);

  // Fallback if current category is restricted
  useEffect(() => {
    if (!isStaff && ['audio', 'models'].includes(currentCategory)) {
      setCurrentCategory('places');
      setSearchParams({ tab: 'places' });
    }
  }, [isStaff, currentCategory]);

  // Real-time Firestore collections
  const [userGames, setUserGames] = useState<Game[]>([]);
  const [userAssets, setUserAssets] = useState<Asset[]>([]);
  const [userUploadedAssets, setUserUploadedAssets] = useState<UploadedAsset[]>([]);

  // Community library state
  const [allUploadedAssets, setAllUploadedAssets] = useState<UploadedAsset[]>([]);
  const [loadingLibrary, setLoadingLibrary] = useState(true);
  const [librarySearch, setLibrarySearch] = useState('');
  const [libraryFilter, setLibraryFilter] = useState<'all' | 'audio' | 'image' | 'model'>('all');

  // Audio players
  const libraryAudioRef = useRef<HTMLAudioElement | null>(null);
  const [playingAssetId, setPlayingAssetId] = useState<string | null>(null);
  const audioPreviewRef = useRef<HTMLAudioElement | null>(null);
  const [isPlayingAudioPreview, setIsPlayingAudioPreview] = useState(false);

  // Gear dropdown state (open gear dropdown per item ID)
  const [openGearId, setOpenGearId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Configure modal state
  interface ConfigItemData {
    id: string;
    collection: 'games' | 'assets' | 'uploaded_assets';
    name: string;
    description: string;
    price?: number;
    isOffSale?: boolean;
    maxPlayers?: number;
    type?: string;
    modelUrl?: string;
    modelScale?: [number, number, number];
    modelOffset?: [number, number, number];
    modelRotation?: [number, number, number];
  }
  const [configItem, setConfigItem] = useState<ConfigItemData | null>(null);
  const [cfgScaleX, setCfgScaleX] = useState(1);
  const [cfgScaleY, setCfgScaleY] = useState(1);
  const [cfgScaleZ, setCfgScaleZ] = useState(1);
  const [cfgUniformScale, setCfgUniformScale] = useState(1);
  const [cfgLockUniform, setCfgLockUniform] = useState(true);
  const [cfgOffsetX, setCfgOffsetX] = useState(0);
  const [cfgOffsetY, setCfgOffsetY] = useState(0);
  const [cfgOffsetZ, setCfgOffsetZ] = useState(0);
  const [cfgRotX, setCfgRotX] = useState(0);
  const [cfgRotY, setCfgRotY] = useState(0);
  const [cfgRotZ, setCfgRotZ] = useState(0);
  const [isCfgHatAutoRotating, setIsCfgHatAutoRotating] = useState(false);
  const [isSavingConfig, setIsSavingConfig] = useState(false);

  // Form states
  const [itemName, setItemName] = useState('');
  const [itemDescription, setItemDescription] = useState('');
  const [itemPrice, setItemPrice] = useState<number>(0);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [filePreviewUrl, setFilePreviewUrl] = useState<string>('');
  const [imageDims, setImageDims] = useState<{ w: number; h: number } | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Hat specific states (.glb file + preview transform)
  const [selectedHatGlb, setSelectedHatGlb] = useState<File | null>(null);
  const [uniformScale, setUniformScale] = useState(1);
  const [lockUniformScale, setLockUniformScale] = useState(true);
  const [scaleX, setScaleX] = useState(1);
  const [scaleY, setScaleY] = useState(1);
  const [scaleZ, setScaleZ] = useState(1);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [offsetZ, setOffsetZ] = useState(0);
  const [rotX, setRotX] = useState(0);
  const [rotY, setRotY] = useState(0);
  const [rotZ, setRotZ] = useState(0);
  const [isHatAutoRotating, setIsHatAutoRotating] = useState(false);
  const hatGlbInputRef = useRef<HTMLInputElement>(null);

  const handleUniformScaleChange = (val: number) => {
    const clamped = Math.max(0.05, Math.min(10, Math.round(val * 100) / 100));
    setUniformScale(clamped);
    if (lockUniformScale) {
      setScaleX(clamped);
      setScaleY(clamped);
      setScaleZ(clamped);
    }
  };

  const handleResetHatTransforms = () => {
    setUniformScale(1);
    setScaleX(1);
    setScaleY(1);
    setScaleZ(1);
    setOffsetX(0);
    setOffsetY(0);
    setOffsetZ(0);
    setRotX(0);
    setRotY(0);
    setRotZ(0);
  };

  const handleCfgUniformScaleChange = (val: number) => {
    const clamped = Math.max(0.05, Math.min(10, Math.round(val * 100) / 100));
    setCfgUniformScale(clamped);
    if (cfgLockUniform) {
      setCfgScaleX(clamped);
      setCfgScaleY(clamped);
      setCfgScaleZ(clamped);
    }
  };

  const handleResetCfgHatTransforms = () => {
    setCfgUniformScale(1);
    setCfgScaleX(1);
    setCfgScaleY(1);
    setCfgScaleZ(1);
    setCfgOffsetX(0);
    setCfgOffsetY(0);
    setCfgOffsetZ(0);
    setCfgRotX(0);
    setCfgRotY(0);
    setRotZ(0);
  };

  const hatPreviewAvatar = useMemo(() => {
    if (!filePreviewUrl) return null;
    return buildHatMannequinAvatar({
      modelUrl: filePreviewUrl,
      modelScale: [scaleX, scaleY, scaleZ],
      modelOffset: [offsetX, offsetY, offsetZ],
      modelRotation: [rotX, rotY, rotZ],
    });
  }, [filePreviewUrl, scaleX, scaleY, scaleZ, offsetX, offsetY, offsetZ, rotX, rotY, rotZ]);

  const cfgHatPreviewAvatar = useMemo(() => {
    if (!configItem?.modelUrl) return null;
    return buildHatMannequinAvatar({
      modelUrl: configItem.modelUrl,
      modelScale: [cfgScaleX, cfgScaleY, cfgScaleZ],
      modelOffset: [cfgOffsetX, cfgOffsetY, cfgOffsetZ],
      modelRotation: [cfgRotX, cfgRotY, cfgRotZ],
    });
  }, [configItem?.modelUrl, cfgScaleX, cfgScaleY, cfgScaleZ, cfgOffsetX, cfgOffsetY, cfgOffsetZ, cfgRotX, cfgRotY, cfgRotZ]);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('.gear-dropdown-container')) {
        setOpenGearId(null);
      }
    };
    window.addEventListener('click', handleClickOutside);
    return () => window.removeEventListener('click', handleClickOutside);
  }, []);

  // Listen to user games
  useEffect(() => {
    if (!profile?.uid) return;
    const q = query(collection(db, 'games'), where('creatorId', '==', profile.uid));
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as Game));
      list.sort((a, b) => (b.sequentialId || 0) - (a.sequentialId || 0));
      setUserGames(list);
    });
    return () => unsub();
  }, [profile?.uid]);

  // Listen to user assets (shirts, faces, hats, decals)
  useEffect(() => {
    if (!profile?.uid) return;
    const q = query(collection(db, 'assets'), where('creatorId', '==', profile.uid));
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as Asset));
      list.sort((a, b) => (b.sequentialId || 0) - (a.sequentialId || 0));
      setUserAssets(list);
    });
    return () => unsub();
  }, [profile?.uid]);

  // Listen to user uploaded_assets (images, audios, models)
  useEffect(() => {
    if (!profile?.uid) return;
    const q = query(collection(db, 'uploaded_assets'), where('creatorId', '==', profile.uid));
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as UploadedAsset));
      list.sort((a, b) => (b.sequentialId || 0) - (a.sequentialId || 0));
      setUserUploadedAssets(list);
    });
    return () => unsub();
  }, [profile?.uid]);

  // Listen to uploaded_assets for community Library (bounded to latest 200 items)
  useEffect(() => {
    const q = query(collection(db, 'uploaded_assets'), orderBy('sequentialId', 'desc'), limit(200));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as UploadedAsset));
        list.sort((a, b) => (b.sequentialId || 0) - (a.sequentialId || 0));
        setAllUploadedAssets(list);
        setLoadingLibrary(false);
      },
      () => setLoadingLibrary(false)
    );
    return () => unsub();
  }, []);

  // Clean preview URLs
  useEffect(() => {
    return () => {
      if (filePreviewUrl) URL.revokeObjectURL(filePreviewUrl);
    };
  }, [filePreviewUrl]);

  // Reset form when changing category
  const handleCategorySwitch = (cat: CreationCategory) => {
    setItemName('');
    setItemDescription('');
    setItemPrice(0);
    setSelectedFile(null);
    setImageDims(null);
    setSelectedHatGlb(null);
    setUniformScale(1);
    setScaleX(1);
    setScaleY(1);
    setScaleZ(1);
    setOffsetX(0);
    setOffsetY(0);
    setOffsetZ(0);
    setRotX(0);
    setRotY(0);
    setRotZ(0);
    setFormError('');
    setFormSuccess('');
    if (filePreviewUrl) {
      URL.revokeObjectURL(filePreviewUrl);
      setFilePreviewUrl('');
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (hatGlbInputRef.current) hatGlbInputRef.current.value = '';
    handleSelectCategory(cat);
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setFormError('');
    setFormSuccess('');
    setSelectedFile(file);
    setImageDims(null);

    // Default item name from filename if empty
    if (!itemName.trim()) {
      const cleanName = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]/g, ' ');
      setItemName(cleanName);
    }

    if (filePreviewUrl) {
      URL.revokeObjectURL(filePreviewUrl);
    }

    try {
      if (file.type.startsWith('image/')) {
        const url = URL.createObjectURL(file);
        setFilePreviewUrl(url);
        const img = new Image();
        img.onload = () => {
          setImageDims({ w: img.naturalWidth, h: img.naturalHeight });
        };
        img.src = url;
      } else {
        setFilePreviewUrl('');
      }
    } catch {}
  };

  const handleDownloadShirtTemplate = () => {
    const dataUrl = generateShirtTemplateDataUrl(64);
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = 'brickla_shirt_template_896x256.png';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleHatGlbSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.glb')) {
      setFormError(language === 'pt' ? 'Envie apenas arquivos .glb para o modelo 3D.' : 'Please upload .glb files only for 3D models.');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setFormError(language === 'pt' ? 'O modelo .glb não pode ultrapassar 15MB.' : 'The .glb model cannot exceed 15MB.');
      return;
    }
    if (filePreviewUrl) {
      URL.revokeObjectURL(filePreviewUrl);
    }
    const blobUrl = URL.createObjectURL(file);
    setFilePreviewUrl(blobUrl);
    setSelectedHatGlb(file);
    setFormError('');
    setFormSuccess('');
    if (!itemName.trim()) {
      const cleanName = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]/g, ' ');
      setItemName(cleanName);
    }
  };

  // Create Place action
  const handleCreatePlace = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!profile) return;

    let targetTitle = itemName.trim();
    if (!targetTitle) {
      const prompted = await (window as any).customPrompt?.(
        language === 'pt' ? 'Digite um nome para o seu novo mundo:' : 'Enter a name for your new world:'
      );
      if (prompted === null || prompted === undefined) return;
      targetTitle = prompted.trim();
    }

    if (!targetTitle) {
      setFormError(language === 'pt' ? 'O nome do mapa não pode ficar vazio.' : 'Place name cannot be empty.');
      return;
    }

    setIsUploading(true);
    setFormError('');
    setFormSuccess('');

    try {
      const filterRes = await filterTextRemote(targetTitle);
      if (!filterRes.success || !filterRes.isAppropriate) {
        setFormError(language === 'pt' ? 'O nome contém palavras não permitidas.' : 'The name contains disallowed words.');
        setIsUploading(false);
        return;
      }

      const counterRef = doc(db, 'counters', 'games');
      const sequentialId = await runTransaction(db, async (tx) => {
        const cSnap = await tx.get(counterRef);
        if (!cSnap.exists()) {
          tx.set(counterRef, { count: 1 });
          return 1;
        } else {
          const next = (cSnap.data().count || 0) + 1;
          tx.update(counterRef, { count: next });
          return next;
        }
      });

      const defaultCover = GAME_COVER_PLACEHOLDERS[Math.abs(sequentialId) % GAME_COVER_PLACEHOLDERS.length];
      const newGame: Omit<Game, 'id'> = {
        sequentialId,
        title: filterBadWords(targetTitle),
        description: itemDescription.trim() || 'No description',
        creator: profile.displayName,
        creatorId: profile.uid,
        thumbnail: defaultCover,
        mapData: [],
        maxPlayers: 8,
        visits: 0,
        weeklyVisits: 0,
        createdAt: new Date().toISOString(),
        baseplate: {
          color: '#55cc55',
          size: [100, 1, 100],
          visible: true,
        },
      };

      const docRef = await addDoc(collection(db, 'games'), newGame);
      setFormSuccess('Concluído!');
      setItemName('');
      setItemDescription('');

      // Open in studio
      editNativeGameInStudio({ id: docRef.id, ...newGame } as Game, profile.uid);
    } catch (err: any) {
      setFormError(err.message || (language === 'pt' ? 'Erro ao criar o mapa.' : 'Failed to create place.'));
    } finally {
      setIsUploading(false);
    }
  };

  // Handle Upload for T-Shirt, Face, Decal, Hat, Audio, Model
  const handleUploadItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;

    if (currentCategory === 'places') {
      return handleCreatePlace(e);
    }

    const trimmedName = itemName.trim();
    if (!trimmedName) {
      setFormError(language === 'pt' ? 'Por favor, digite o nome do item.' : 'Please enter an item name.');
      return;
    }

    const nameErr = validateItemName(trimmedName);
    if (nameErr) {
      setFormError(nameErr);
      return;
    }

    if (currentCategory === 'hats') {
      if (!selectedHatGlb) {
        setFormError(language === 'pt' ? 'Por favor, selecione o arquivo 3D (.glb) do chapéu.' : 'Please select the 3D (.glb) model for the hat.');
        return;
      }
    } else {
      if (!selectedFile) {
        setFormError(language === 'pt' ? 'Por favor, selecione um arquivo para enviar.' : 'Please select a file to upload.');
        return;
      }
    }

    setIsUploading(true);
    setFormError('');
    setFormSuccess('');

    try {
      // 1. Text moderation
      const filterRes = await filterTextRemote(trimmedName);
      if (!filterRes.success || !filterRes.isAppropriate) {
        setFormError(language === 'pt' ? 'O nome contém palavras não permitidas.' : 'Name contains disallowed words.');
        setIsUploading(false);
        return;
      }

      // 2. Process according to category
      if (currentCategory === 'tshirts' || currentCategory === 'shirts' || currentCategory === 'faces') {
        // Image check
        if (!selectedFile) return;

        // Validate template aspect ratio (7:2) specifically for complete shirts (shirtv2)
        if (currentCategory === 'shirts' && imageDims && !isShirtTemplateSize(imageDims.w, imageDims.h)) {
          setFormError(
            language === 'pt'
              ? 'Tamanho inválido! Só aceita as resoluções 448×128, 896×256 ou 1792×512 px.'
              : 'Invalid size! Only 448×128, 896×256 or 1792×512 px resolutions are accepted.'
          );
          setIsUploading(false);
          return;
        }

        const safety = await checkImageSafety(selectedFile, language === 'pt' ? 'pt' : 'en');
        if (!safety.isSafe) {
          setFormError(safety.reason || (language === 'pt' ? 'A imagem não foi aprovada pelo filtro de segurança.' : 'Image did not pass safety moderation.'));
          setIsUploading(false);
          return;
        }

        const uploadedUrl = await uploadToCloudinary(selectedFile, 'image', isStaff);

        // Increment assets counter
        const counterRef = doc(db, 'counters', 'assets');
        const sequentialId = await runTransaction(db, async (tx) => {
          const cSnap = await tx.get(counterRef);
          if (!cSnap.exists()) {
            tx.set(counterRef, { count: 1 });
            return 1;
          } else {
            const next = (cSnap.data().count || 0) + 1;
            tx.update(counterRef, { count: next });
            return next;
          }
        });

        const targetType = currentCategory === 'tshirts' ? 'tshirt' : currentCategory === 'shirts' ? 'shirtv2' : 'face';

        let thumbnailUrl = '';
        if (targetType === 'shirtv2') {
          try {
            thumbnailUrl = await generateAndUploadAssetThumbnail('shirtv2', {
              name: trimmedName,
              imageUrl: uploadedUrl,
            });
          } catch (thumbErr) {
            console.warn('Could not pre-render shirtv2 cover:', thumbErr);
          }
        }

        const docRef = await addDoc(collection(db, 'assets'), {
          sequentialId,
          name: filterBadWords(trimmedName),
          type: targetType,
          creator: profile.displayName,
          creatorId: profile.uid,
          imageUrl: uploadedUrl,
          ...(thumbnailUrl ? { thumbnailUrl } : {}),
          price: Math.max(0, Number(itemPrice) || 0),
          description: filterBadWords(itemDescription.trim()),
          isModerated: !isStaff,
          moderationStatus: isStaff ? null : 'pending_co_approval',
          isApproved: isStaff,
          sales: 0,
          createdAt: new Date().toISOString(),
        });

        // Add to creator's inventory
        await updateDoc(doc(db, 'users', profile.uid), {
          inventory: arrayUnion(docRef.id),
          lastCreatedAssetId: docRef.id,
        });

        setFormSuccess('Concluído!');
      } else if (currentCategory === 'decals') {
        // Image Decal
        if (!selectedFile) return;
        const safety = await checkImageSafety(selectedFile, language === 'pt' ? 'pt' : 'en');
        if (!safety.isSafe) {
          setFormError(safety.reason || (language === 'pt' ? 'A imagem não foi aprovada pelo filtro.' : 'Image did not pass safety check.'));
          setIsUploading(false);
          return;
        }

        const uploadedUrl = await uploadToCloudinary(selectedFile, 'image', isStaff);

        // Increment uploaded_assets counter
        const counterRef = doc(db, 'counters', 'uploaded_assets');
        const sequentialId = await runTransaction(db, async (tx) => {
          const cSnap = await tx.get(counterRef);
          if (!cSnap.exists()) {
            tx.set(counterRef, { count: 1 });
            return 1;
          } else {
            const next = (cSnap.data().count || 0) + 1;
            tx.update(counterRef, { count: next });
            return next;
          }
        });

        // Save in uploaded_assets
        await addDoc(collection(db, 'uploaded_assets'), {
          sequentialId,
          name: filterBadWords(trimmedName),
          description: filterBadWords(itemDescription.trim()),
          url: uploadedUrl,
          fileType: 'image',
          mimeType: selectedFile.type || 'image/png',
          fileSize: selectedFile.size || 0,
          fileName: selectedFile.name,
          creator: profile.displayName,
          creatorId: profile.uid,
          createdAt: new Date().toISOString(),
        });

        // Also save in assets collection with type 'other' / decal
        await addDoc(collection(db, 'assets'), {
          sequentialId,
          name: filterBadWords(trimmedName),
          type: 'other',
          creator: profile.displayName,
          creatorId: profile.uid,
          imageUrl: uploadedUrl,
          price: 0,
          description: filterBadWords(itemDescription.trim()),
          isModerated: !isStaff,
          moderationStatus: isStaff ? null : 'pending_co_approval',
          isApproved: isStaff,
          sales: 0,
          createdAt: new Date().toISOString(),
        });

        setFormSuccess('Concluído!');
      } else if (currentCategory === 'hats') {
        // Hats (Staff only)
        if (!selectedHatGlb) return;
        const glbUrl = await uploadToCloudinary(selectedHatGlb, 'raw', true);
        let textureUrl = '';
        if (selectedFile) {
          textureUrl = await uploadToCloudinary(selectedFile, 'image', true);
        }

        const counterRef = doc(db, 'counters', 'assets');
        const sequentialId = await runTransaction(db, async (tx) => {
          const cSnap = await tx.get(counterRef);
          if (!cSnap.exists()) {
            tx.set(counterRef, { count: 1 });
            return 1;
          } else {
            const next = (cSnap.data().count || 0) + 1;
            tx.update(counterRef, { count: next });
            return next;
          }
        });

        let thumbnailUrl = '';
        try {
          thumbnailUrl = await generateAndUploadAssetThumbnail('hat', {
            name: trimmedName,
            imageUrl: textureUrl || '',
            modelUrl: glbUrl,
            modelScale: [scaleX, scaleY, scaleZ],
            modelOffset: [offsetX, offsetY, offsetZ],
            modelRotation: [rotX, rotY, rotZ],
          });
        } catch (thumbErr) {
          console.warn('Could not pre-render hat cover:', thumbErr);
        }

        const docRef = await addDoc(collection(db, 'assets'), {
          sequentialId,
          name: filterBadWords(trimmedName),
          type: 'hat',
          creator: profile.displayName,
          creatorId: profile.uid,
          imageUrl: textureUrl || '',
          ...(thumbnailUrl ? { thumbnailUrl } : {}),
          modelUrl: glbUrl,
          modelScale: [scaleX, scaleY, scaleZ],
          modelOffset: [offsetX, offsetY, offsetZ],
          modelRotation: [rotX, rotY, rotZ],
          price: Math.max(0, Number(itemPrice) || 0),
          description: filterBadWords(itemDescription.trim()),
          isModerated: !isStaff,
          moderationStatus: isStaff ? null : 'pending_co_approval',
          isApproved: isStaff,
          sales: 0,
          createdAt: new Date().toISOString(),
        });

        await updateDoc(doc(db, 'users', profile.uid), {
          inventory: arrayUnion(docRef.id),
          lastCreatedAssetId: docRef.id,
        });

        setFormSuccess('Concluído!');
      } else if (currentCategory === 'audio') {
        // Audio (Staff only)
        if (!selectedFile) return;
        const uploadedUrl = await uploadToCloudinary(selectedFile, 'video', true);

        const counterRef = doc(db, 'counters', 'uploaded_assets');
        const sequentialId = await runTransaction(db, async (tx) => {
          const cSnap = await tx.get(counterRef);
          if (!cSnap.exists()) {
            tx.set(counterRef, { count: 1 });
            return 1;
          } else {
            const next = (cSnap.data().count || 0) + 1;
            tx.update(counterRef, { count: next });
            return next;
          }
        });

        await addDoc(collection(db, 'uploaded_assets'), {
          sequentialId,
          name: filterBadWords(trimmedName),
          description: filterBadWords(itemDescription.trim()),
          url: uploadedUrl,
          fileType: 'audio',
          mimeType: selectedFile.type || 'audio/mpeg',
          fileSize: selectedFile.size || 0,
          fileName: selectedFile.name,
          creator: profile.displayName,
          creatorId: profile.uid,
          createdAt: new Date().toISOString(),
        });

        setFormSuccess('Concluído!');
      } else if (currentCategory === 'models') {
        // Models (Staff only)
        if (!selectedFile) return;
        const uploadedUrl = await uploadToCloudinary(selectedFile, 'raw', true);

        const counterRef = doc(db, 'counters', 'uploaded_assets');
        const sequentialId = await runTransaction(db, async (tx) => {
          const cSnap = await tx.get(counterRef);
          if (!cSnap.exists()) {
            tx.set(counterRef, { count: 1 });
            return 1;
          } else {
            const next = (cSnap.data().count || 0) + 1;
            tx.update(counterRef, { count: next });
            return next;
          }
        });

        await addDoc(collection(db, 'uploaded_assets'), {
          sequentialId,
          name: filterBadWords(trimmedName),
          description: filterBadWords(itemDescription.trim()),
          url: uploadedUrl,
          fileType: 'model',
          mimeType: selectedFile.type || 'model/gltf-binary',
          fileSize: selectedFile.size || 0,
          fileName: selectedFile.name,
          creator: profile.displayName,
          creatorId: profile.uid,
          createdAt: new Date().toISOString(),
        });

        setFormSuccess('Concluído!');
      }

      // Reset fields
      setItemName('');
      setItemDescription('');
      setItemPrice(0);
      setSelectedFile(null);
      setImageDims(null);
      setSelectedHatGlb(null);
      setUniformScale(1);
      setScaleX(1);
      setScaleY(1);
      setScaleZ(1);
      setOffsetX(0);
      setOffsetY(0);
      setOffsetZ(0);
      setRotX(0);
      setRotY(0);
      setRotZ(0);
      if (filePreviewUrl) {
        URL.revokeObjectURL(filePreviewUrl);
        setFilePreviewUrl('');
      }
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (hatGlbInputRef.current) hatGlbInputRef.current.value = '';
    } catch (err: any) {
      console.error('Upload error:', err);
      setFormError(err.message || (language === 'pt' ? 'Falha ao enviar o arquivo.' : 'Failed to upload item.'));
    } finally {
      setIsUploading(false);
    }
  };

  // Copy ID helper
  const handleCopyId = (idStr: string | number) => {
    navigator.clipboard.writeText(String(idStr));
    setCopiedId(String(idStr));
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Delete item helper
  const handleDeleteItem = async (col: 'games' | 'assets' | 'uploaded_assets', docId: string, itemName: string) => {
    const confirmMsg =
      language === 'pt'
        ? `Tem certeza que deseja excluir "${itemName}"? Esta ação não pode ser desfeita.`
        : `Are you sure you want to delete "${itemName}"? This cannot be undone.`;
    const confirmFn = (window as any).customConfirm;
    const confirmed = confirmFn ? await confirmFn(confirmMsg) : false;
    if (!confirmed) return;

    try {
      await deleteDoc(doc(db, col, docId));
      setOpenGearId(null);
    } catch (err: any) {
      alert((language === 'pt' ? 'Erro ao excluir: ' : 'Failed to delete: ') + err.message);
    }
  };

  // Open Config modal helper
  const handleOpenConfig = (item: any) => {
    const raw = item.rawItem || {};
    const scale = raw.modelScale || [1, 1, 1];
    const offset = raw.modelOffset || [0, 0, 0];
    const rot = raw.modelRotation || [0, 0, 0];
    const s0 = typeof scale[0] === 'number' ? scale[0] : 1;
    const s1 = typeof scale[1] === 'number' ? scale[1] : 1;
    const s2 = typeof scale[2] === 'number' ? scale[2] : 1;
    setCfgScaleX(s0);
    setCfgScaleY(s1);
    setCfgScaleZ(s2);
    setCfgUniformScale(s0);
    setCfgLockUniform(s0 === s1 && s1 === s2);
    setCfgOffsetX(typeof offset[0] === 'number' ? offset[0] : 0);
    setCfgOffsetY(typeof offset[1] === 'number' ? offset[1] : 0);
    setCfgOffsetZ(typeof offset[2] === 'number' ? offset[2] : 0);
    setCfgRotX(typeof rot[0] === 'number' ? rot[0] : 0);
    setCfgRotY(typeof rot[1] === 'number' ? rot[1] : 0);
    setCfgRotZ(typeof rot[2] === 'number' ? rot[2] : 0);
    setConfigItem({
      id: item.id,
      collection: item.collection,
      name: item.name,
      description: item.description || '',
      price: item.price,
      isOffSale: raw.isOffSale,
      maxPlayers: raw.maxPlayers,
      type: item.type,
      modelUrl: raw.modelUrl || item.url,
      modelScale: [s0, s1, s2],
      modelOffset: offset,
      modelRotation: rot,
    });
    setOpenGearId(null);
  };

  // Save Config modal changes
  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!configItem) return;

    setIsSavingConfig(true);
    try {
      const updates: any = {
        name: filterBadWords(configItem.name.trim()),
        description: filterBadWords(configItem.description.trim()),
      };

      if (configItem.collection === 'assets') {
        updates.price = Math.max(0, Number(configItem.price) || 0);
        updates.isOffSale = !!configItem.isOffSale;

        if (configItem.type === 'hat' && configItem.modelUrl) {
          updates.modelScale = [cfgScaleX, cfgScaleY, cfgScaleZ];
          updates.modelOffset = [cfgOffsetX, cfgOffsetY, cfgOffsetZ];
          updates.modelRotation = [cfgRotX, cfgRotY, cfgRotZ];

          try {
            const newThumb = await generateAndUploadAssetThumbnail('hat', {
              name: configItem.name,
              imageUrl: '',
              modelUrl: configItem.modelUrl,
              modelScale: [cfgScaleX, cfgScaleY, cfgScaleZ],
              modelOffset: [cfgOffsetX, cfgOffsetY, cfgOffsetZ],
              modelRotation: [cfgRotX, cfgRotY, cfgRotZ],
            });
            if (newThumb) updates.thumbnailUrl = newThumb;
          } catch (tErr) {
            console.warn('Failed to update hat thumbnail:', tErr);
          }
        }
      } else if (configItem.collection === 'games') {
        updates.title = filterBadWords(configItem.name.trim());
        if (configItem.maxPlayers) {
          updates.maxPlayers = Math.max(1, Number(configItem.maxPlayers));
        }
      }

      await updateDoc(doc(db, configItem.collection, configItem.id), updates);
      setConfigItem(null);
      setOpenGearId(null);
    } catch (err: any) {
      alert((language === 'pt' ? 'Erro ao atualizar: ' : 'Failed to update: ') + err.message);
    } finally {
      setIsSavingConfig(false);
    }
  };

  // Audio Play/Pause helper
  const handleToggleAudio = (audioUrl: string, assetId: string) => {
    if (!libraryAudioRef.current) return;
    if (playingAssetId === assetId) {
      libraryAudioRef.current.pause();
      setPlayingAssetId(null);
    } else {
      libraryAudioRef.current.src = audioUrl;
      libraryAudioRef.current.play().then(() => {
        setPlayingAssetId(assetId);
      }).catch(err => {
        console.warn('Audio play error:', err);
      });
    }
  };

  // Get active items to display based on sidebar category
  const getCategoryItems = () => {
    switch (currentCategory) {
      case 'places':
        return userGames.map((g) => ({
          id: g.id,
          sequentialId: g.sequentialId,
          name: g.title,
          description: g.description,
          thumbnail: getGameThumbnail(g.thumbnail, g.sequentialId || g.id),
          createdAt: g.createdAt,
          sales: g.visits || 0,
          price: 0,
          isApproved: true,
          statusText: language === 'pt' ? 'Ativo' : 'Active',
          collection: 'games' as const,
          isPlace: true,
          rawItem: g,
        }));
      case 'tshirts':
        return userAssets
          .filter((a) => a.type === 'tshirt' || a.type === 'shirt')
          .map((a) => ({
            id: a.id || '',
            sequentialId: a.sequentialId,
            name: a.name,
            description: a.description,
            thumbnail: a.imageUrl,
            createdAt: a.createdAt,
            sales: a.sales || 0,
            price: a.price || 0,
            isApproved: a.isApproved ?? (a.moderationStatus !== 'pending_co_approval'),
            statusText:
              a.isApproved ?? (a.moderationStatus !== 'pending_co_approval')
                ? language === 'pt' ? 'Aprovado' : 'Approved'
                : language === 'pt' ? 'Aguardando aprovação' : 'Awaiting approval',
            collection: 'assets' as const,
            isCatalog: true,
            rawItem: a,
          }));
      case 'shirts':
        return userAssets
          .filter((a) => a.type === 'shirtv2')
          .map((a) => ({
            id: a.id || '',
            sequentialId: a.sequentialId,
            name: a.name,
            description: a.description,
            thumbnail: a.imageUrl,
            createdAt: a.createdAt,
            sales: a.sales || 0,
            price: a.price || 0,
            isApproved: a.isApproved ?? (a.moderationStatus !== 'pending_co_approval'),
            statusText:
              a.isApproved ?? (a.moderationStatus !== 'pending_co_approval')
                ? language === 'pt' ? 'Aprovado' : 'Approved'
                : language === 'pt' ? 'Aguardando aprovação' : 'Awaiting approval',
            collection: 'assets' as const,
            isCatalog: true,
            isShirtV2: true,
            rawItem: a,
          }));
      case 'faces':
        return userAssets
          .filter((a) => a.type === 'face')
          .map((a) => ({
            id: a.id || '',
            sequentialId: a.sequentialId,
            name: a.name,
            description: a.description,
            thumbnail: a.imageUrl,
            createdAt: a.createdAt,
            sales: a.sales || 0,
            price: a.price || 0,
            isApproved: a.isApproved ?? (a.moderationStatus !== 'pending_co_approval'),
            statusText:
              a.isApproved ?? (a.moderationStatus !== 'pending_co_approval')
                ? language === 'pt' ? 'Aprovado' : 'Approved'
                : language === 'pt' ? 'Aguardando aprovação' : 'Awaiting approval',
            collection: 'assets' as const,
            isCatalog: true,
            rawItem: a,
          }));
      case 'decals': {
        // Collect from uploaded_assets (image) + assets (other/decal)
        const fromUploaded = userUploadedAssets
          .filter((u) => u.fileType === 'image')
          .map((u) => ({
            id: u.id || '',
            sequentialId: u.sequentialId,
            name: u.name,
            description: u.name,
            thumbnail: u.url,
            createdAt: u.createdAt,
            sales: 0,
            price: 0,
            isApproved: true,
            collection: 'uploaded_assets' as const,
            isDecal: true,
            rawItem: u,
          }));
        const fromAssets = userAssets
          .filter((a) => a.type === 'other')
          .map((a) => ({
            id: a.id || '',
            sequentialId: a.sequentialId,
            name: a.name,
            description: a.description,
            thumbnail: a.imageUrl,
            createdAt: a.createdAt,
            sales: a.sales || 0,
            price: a.price || 0,
            isApproved: a.isApproved ?? (a.moderationStatus !== 'pending_co_approval'),
            collection: 'assets' as const,
            isDecal: true,
            rawItem: a,
          }));
        // Deduplicate by sequentialId or url
        const seen = new Set<string>();
        const combined = [];
        for (const it of [...fromUploaded, ...fromAssets]) {
          const key = String(it.sequentialId || it.id || it.thumbnail);
          if (!seen.has(key)) {
            seen.add(key);
            combined.push(it);
          }
        }
        return combined;
      }
      case 'hats':
        return userAssets
          .filter((a) => a.type === 'hat')
          .map((a) => ({
            id: a.id || '',
            sequentialId: a.sequentialId,
            name: a.name,
            description: a.description,
            thumbnail: a.imageUrl || '',
            createdAt: a.createdAt,
            sales: a.sales || 0,
            price: a.price || 0,
            isApproved: true,
            collection: 'assets' as const,
            isCatalog: true,
            isHat: true,
            rawItem: a,
          }));
      case 'audio':
        return userUploadedAssets
          .filter((u) => u.fileType === 'audio')
          .map((u) => ({
            id: u.id || '',
            sequentialId: u.sequentialId,
            name: u.name,
            description: u.name,
            thumbnail: '',
            createdAt: u.createdAt,
            sales: 0,
            price: 0,
            isApproved: true,
            collection: 'uploaded_assets' as const,
            isAudio: true,
            url: u.url,
            rawItem: u,
          }));
      case 'models':
        return userUploadedAssets
          .filter((u) => u.fileType === 'model')
          .map((u) => ({
            id: u.id || '',
            sequentialId: u.sequentialId,
            name: u.name,
            description: u.name,
            thumbnail: '',
            createdAt: u.createdAt,
            sales: 0,
            price: 0,
            isApproved: true,
            collection: 'uploaded_assets' as const,
            isModel: true,
            url: u.url,
            rawItem: u,
          }));
      default:
        return [];
    }
  };

  const categoryItems = getCategoryItems();

  // Category titles & hints exactly as shown in reference images
  const getCategoryMeta = () => {
    switch (currentCategory) {
      case 'places':
        return {
          createTitle: language === 'pt' ? 'Criar um Mapa' : 'Create a Place',
          hint: '',
          nameLabel: language === 'pt' ? 'Nome do Mapa' : 'Place Name',
          sectionTitle: language === 'pt' ? 'Mapas' : 'Places',
        };
      case 'shirts':
        return {
          createTitle: language === 'pt' ? 'Criar uma Camisa' : 'Create a Shirt',
          hint: '',
          nameLabel: language === 'pt' ? 'Nome da Camisa' : 'Shirt Name',
          sectionTitle: language === 'pt' ? 'Camisas' : 'Shirts',
        };
      case 'tshirts':
        return {
          createTitle: language === 'pt' ? 'Criar uma T-Shirt' : 'Create a T-Shirt',
          hint: '',
          nameLabel: language === 'pt' ? 'Nome da T-Shirt' : 'T-Shirt Name',
          sectionTitle: 'T-Shirts',
        };
      case 'faces':
        return {
          createTitle: language === 'pt' ? 'Criar um Rosto' : 'Create a Face',
          hint: language === 'pt' ? 'Apenas imagens PNG ou JPEG.' : 'PNG or JPEG images only.',
          nameLabel: language === 'pt' ? 'Nome do Rosto' : 'Face Name',
          sectionTitle: language === 'pt' ? 'Rostos' : 'Faces',
        };
      case 'decals':
        return {
          createTitle: language === 'pt' ? 'Criar uma Imagem' : 'Create a Decal',
          hint: '',
          nameLabel: language === 'pt' ? 'Nome da Imagem' : 'Decal Name',
          sectionTitle: language === 'pt' ? 'Imagens' : 'Decals',
        };
      case 'hats':
        return {
          createTitle: language === 'pt' ? 'Criar um Chapéu' : 'Create a Hat',
          hint: '',
          nameLabel: language === 'pt' ? 'Nome do Chapéu' : 'Hat Name',
          sectionTitle: language === 'pt' ? 'Chapéus' : 'Hats',
        };
      case 'audio':
        return {
          createTitle: language === 'pt' ? 'Criar um Áudio' : 'Create an Audio',
          hint: '',
          nameLabel: language === 'pt' ? 'Nome do Áudio' : 'Audio Name',
          sectionTitle: language === 'pt' ? 'Áudios' : 'Audio',
        };
      case 'models':
        return {
          createTitle: language === 'pt' ? 'Criar um Modelo' : 'Create a Model',
          hint: '',
          nameLabel: language === 'pt' ? 'Nome do Modelo' : 'Model Name',
          sectionTitle: language === 'pt' ? 'Modelos' : 'Models',
        };
    }
  };

  const meta = getCategoryMeta();

  // Filtered community assets for library
  const filteredLibraryAssets = allUploadedAssets.filter((item) => {
    const matchesType = libraryFilter === 'all' || item.fileType === libraryFilter;
    const q = librarySearch.trim().toLowerCase();
    if (!q) return matchesType;
    const matchesName = (item.name || '').toLowerCase().includes(q);
    const matchesId = String(item.sequentialId).includes(q) || (item.id && item.id.toLowerCase().includes(q));
    const matchesCreator = (item.creator || '').toLowerCase().includes(q);
    return matchesType && (matchesName || matchesId || matchesCreator);
  });

  return (
    <div className="font-sans text-[#222222] select-none pb-16">
      {/* Background audio player for previewing sounds */}
      <audio ref={libraryAudioRef} onEnded={() => setPlayingAssetId(null)} />

      {/* Top Tabs: Minhas Criações | Biblioteca (styled matching /games trapezoid tabs) */}
      <div className="flex items-end border-b border-gray-400 mb-6 px-1 pt-1">
        <div className="flex items-end">
          <button
            onClick={() => handleSelectMainTab('creations')}
            className={`px-7 py-1.5 text-xs font-bold border-t border-l border-r border-gray-400 rounded-t-lg transition-colors cursor-pointer text-black ${
              activeMainTab === 'creations'
                ? 'bg-[#eeeeee] -mb-[1px] z-10 border-t-2 border-t-[#0055b3]'
                : 'bg-[#cccccc] hover:bg-[#dddddd]'
            }`}
            style={{ clipPath: 'polygon(8% 0%, 92% 0%, 100% 100%, 0% 100%)' }}
          >
            {language === 'pt' ? 'Minhas Criações' : 'My Creations'}
          </button>
          <button
            onClick={() => handleSelectMainTab('library')}
            className={`px-7 py-1.5 text-xs font-bold border-t border-l border-r border-gray-400 rounded-t-lg transition-colors cursor-pointer text-black ${
              activeMainTab === 'library'
                ? 'bg-[#eeeeee] -mb-[1px] z-10 border-t-2 border-t-[#0055b3]'
                : 'bg-[#cccccc] hover:bg-[#dddddd]'
            }`}
            style={{ clipPath: 'polygon(8% 0%, 92% 0%, 100% 100%, 0% 100%)' }}
          >
            {language === 'pt' ? 'Biblioteca' : 'Library'}
          </button>
        </div>
      </div>

      {activeMainTab === 'creations' ? (
        <div className="flex flex-col md:flex-row gap-6 items-start">
          {/* SIDEBAR - Only exists on /create */}
          <div className="w-full md:w-52 shrink-0 bg-[#f4f4f4] border border-gray-300 p-3 shadow-xs">
            <h3 className="font-bold text-xs uppercase tracking-wider text-gray-700 mb-3 px-1 border-b border-gray-200 pb-1">
              {language === 'pt' ? 'Minhas criações' : 'My Creations'}
            </h3>
            <div className="space-y-0.5">
              {visibleCategories.map((cat) => {
                const isActive = currentCategory === cat.id;
                const label = language === 'pt' ? cat.ptLabel : cat.enLabel;
                return (
                  <button
                    key={cat.id}
                    onClick={() => handleCategorySwitch(cat.id)}
                    className={`block w-full text-left px-2.5 py-1.5 text-xs transition-colors rounded-none ${
                      isActive
                        ? 'font-bold text-gray-900 bg-[#e0e0e0] border-l-3 border-[#0055b3]'
                        : 'text-[#0055b3] hover:underline hover:bg-gray-200/50'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* MAIN WORKSPACE - Follows the exact design from user's screenshots */}
          <div className="flex-1 w-full bg-white border border-gray-200 p-6 shadow-xs min-h-[500px]">
            {/* Create Title */}
            <h1 className="text-2xl md:text-3xl font-normal text-[#222222] mb-1 tracking-tight font-sans">
              {meta.createTitle}
            </h1>

            {/* Subtitle / format hint or Shirt template download link */}
            {currentCategory === 'shirts' ? (
              <div className="mb-5">
                <button
                  type="button"
                  onClick={handleDownloadShirtTemplate}
                  className="inline-flex items-center gap-1.5 text-xs text-[#0055b3] hover:underline font-medium cursor-pointer"
                >
                  <Download size={13} />
                  {language === 'pt' ? 'Baixar Template' : 'Download Template'}
                </button>
              </div>
            ) : meta.hint ? (
              <p className="text-xs text-gray-600 mb-5">{meta.hint}</p>
            ) : (
              <div className="mb-4" />
            )}

            {/* Error & Success Messages */}
            {formError && (
              <div className="mb-4 p-2.5 bg-red-50 border border-red-300 text-red-700 text-xs flex items-center gap-2">
                <AlertCircle size={15} className="shrink-0 text-red-600" />
                <span>{formError}</span>
              </div>
            )}
            {formSuccess && (
              <div className="mb-4 p-2.5 bg-green-50 border border-green-300 text-green-700 text-xs flex items-center gap-2">
                <CheckCircle2 size={15} className="shrink-0 text-green-600" />
                <span>{formSuccess}</span>
              </div>
            )}

            {/* UPLOAD FORM */}
            <form onSubmit={handleUploadItem} className="space-y-3 max-w-2xl">
              {/* Places Creation Specific UI */}
              {currentCategory === 'places' ? (
                <>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                    <span className="sm:w-28 text-gray-700 font-medium">
                      {language === 'pt' ? 'Nome do Mapa:' : 'Place Name:'}
                    </span>
                    <input
                      type="text"
                      value={itemName}
                      onChange={(e) => setItemName(e.target.value)}
                      placeholder={language === 'pt' ? 'Ex: Meu Mundo Incrível' : 'e.g. My Awesome Place'}
                      maxLength={50}
                      className="border border-gray-400 px-2 py-1 text-xs w-full sm:w-80 bg-white outline-none focus:border-blue-600"
                    />
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                    <span className="sm:w-28 text-gray-700 font-medium">
                      {language === 'pt' ? 'Descrição:' : 'Description:'}
                    </span>
                    <input
                      type="text"
                      value={itemDescription}
                      onChange={(e) => setItemDescription(e.target.value)}
                      placeholder={language === 'pt' ? 'Descrição breve do seu jogo' : 'Short description'}
                      maxLength={200}
                      className="border border-gray-400 px-2 py-1 text-xs w-full sm:w-80 bg-white outline-none focus:border-blue-600"
                    />
                  </div>

                  <div className="pt-2">
                    <button
                      type="submit"
                      disabled={isUploading}
                      className="bg-[#b83800] hover:bg-[#a03000] text-white font-bold text-xs uppercase px-5 py-2 rounded-none shadow-none transition-all active:translate-y-px disabled:opacity-50 cursor-pointer"
                    >
                      {isUploading
                        ? language === 'pt' ? 'Criando...' : 'Creating...'
                        : language === 'pt' ? 'Criar Novo Lugar' : 'Create New Place'}
                    </button>
                  </div>
                </>
              ) : currentCategory === 'hats' ? (
                /* Hats Specific Upload UI */
                <>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                    <span className="sm:w-28 text-gray-700 font-medium">
                      {language === 'pt' ? 'Modelo 3D (.glb):' : '3D Model (.glb):'}
                    </span>
                    <input
                      ref={hatGlbInputRef}
                      type="file"
                      accept=".glb"
                      onChange={handleHatGlbSelect}
                      className="text-xs file:mr-2 file:py-1 file:px-2.5 file:border file:border-gray-400 file:text-xs file:bg-gray-100 file:hover:bg-gray-200 file:cursor-pointer"
                    />
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                    <span className="sm:w-28 text-gray-700 font-medium">{meta.nameLabel}:</span>
                    <input
                      type="text"
                      value={itemName}
                      onChange={(e) => setItemName(e.target.value)}
                      maxLength={50}
                      placeholder={language === 'pt' ? 'Ex: Chapéu de Cowboy Azul' : 'e.g. Blue Cowboy Hat'}
                      className="border border-gray-400 px-2 py-1 text-xs w-full sm:w-80 bg-white outline-none focus:border-blue-600"
                    />
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                    <span className="sm:w-28 text-gray-700 font-medium">
                      {language === 'pt' ? 'Descrição:' : 'Description:'}
                    </span>
                    <input
                      type="text"
                      value={itemDescription}
                      onChange={(e) => setItemDescription(e.target.value)}
                      maxLength={200}
                      placeholder={language === 'pt' ? 'Descrição do seu chapéu' : 'Hat description'}
                      className="border border-gray-400 px-2 py-1 text-xs w-full sm:w-80 bg-white outline-none focus:border-blue-600"
                    />
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                    <span className="sm:w-28 text-gray-700 font-medium">
                      {language === 'pt' ? 'Preço (B$):' : 'Price (B$):'}
                    </span>
                    <input
                      type="number"
                      min="0"
                      max="100000"
                      value={itemPrice}
                      onChange={(e) => setItemPrice(Math.max(0, parseInt(e.target.value) || 0))}
                      className="border border-gray-400 px-2 py-1 text-xs w-28 bg-white outline-none focus:border-blue-600"
                    />
                    <span className="text-gray-500 text-[11px]">
                      {language === 'pt' ? '(0 para Grátis)' : '(0 for Free)'}
                    </span>
                  </div>

                  {/* 3D LIVE PREVIEW & HAT ADJUSTMENT PANEL */}
                  {selectedHatGlb && filePreviewUrl && hatPreviewAvatar && (
                    <div className="border border-gray-300 bg-[#f8f8f8] p-3 space-y-3">
                      {/* Header */}
                      <div className="flex flex-wrap items-center justify-between border-b border-gray-300 pb-1.5 gap-2">
                        <div className="text-xs font-bold text-gray-800">
                          {language === 'pt' ? 'Prévia 3D e Ajuste do Chapéu' : '3D Preview & Hat Adjustment'}
                          <span className="font-normal text-gray-500 ml-2 text-[11px]">({selectedHatGlb.name})</span>
                        </div>
                        <button
                          type="button"
                          onClick={handleResetHatTransforms}
                          className="text-[11px] text-[#0055b3] hover:underline cursor-pointer bg-transparent border-0 p-0"
                          title={language === 'pt' ? 'Redefinir tamanho, posição e rotação' : 'Reset scale, offset and rotation'}
                        >
                          {language === 'pt' ? '[Restaurar Padrão]' : '[Reset to Defaults]'}
                        </button>
                      </div>

                      {/* Main layout: 3D Viewport on Left, Controls on Right */}
                      <div className="flex flex-col md:flex-row gap-4 items-start">
                        {/* 3D Mannequin Viewport Box */}
                        <div className="w-full md:w-56 shrink-0 flex flex-col items-center">
                          <div className="w-full aspect-square bg-white border border-gray-400 select-none">
                            <Avatar3D
                              avatar={hatPreviewAvatar}
                              isInteractive={true}
                              autoRotate={isHatAutoRotating}
                            />
                          </div>
                          <div className="w-full flex items-center justify-between text-[11px] text-gray-600 mt-1 px-0.5">
                            <span className="text-[10px] text-gray-500">
                              {language === 'pt' ? 'Arraste para girar' : 'Drag to rotate'}
                            </span>
                            <button
                              type="button"
                              onClick={() => setIsHatAutoRotating(!isHatAutoRotating)}
                              className="text-[#0055b3] hover:underline cursor-pointer text-[10px]"
                            >
                              {isHatAutoRotating
                                ? (language === 'pt' ? '[Pausar giro]' : '[Pause spin]')
                                : (language === 'pt' ? '[Girar 3D]' : '[Spin 3D]')}
                            </button>
                          </div>
                          <span className="text-[10px] text-gray-500 mt-1 text-center">
                            {language === 'pt'
                              ? 'Encaixe o chapéu na cabeça do boneco.'
                              : 'Fit hat onto character head.'}
                          </span>
                        </div>

                        {/* Controls Column */}
                        <div className="flex-1 w-full space-y-3 text-xs">
                          {/* 1. Scale Section */}
                          <div className="border border-gray-300 bg-white p-2.5 space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="font-bold text-gray-700 text-[11px]">
                                {language === 'pt' ? 'Tamanho / Escala:' : 'Scale / Size:'}
                              </span>
                              <label className="flex items-center gap-1 text-[11px] text-gray-600 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={!lockUniformScale}
                                  onChange={(e) => {
                                    const separate = e.target.checked;
                                    setLockUniformScale(!separate);
                                    if (!separate) {
                                      setScaleX(uniformScale);
                                      setScaleY(uniformScale);
                                      setScaleZ(uniformScale);
                                    }
                                  }}
                                  className="cursor-pointer"
                                />
                                <span>{language === 'pt' ? 'Ajustar eixos separadamente' : 'Separate axes'}</span>
                              </label>
                            </div>

                            {/* Main Uniform Scale Slider */}
                            <div className="flex items-center gap-2">
                              <span className="w-14 text-gray-600 text-[11px]">
                                {language === 'pt' ? 'Geral:' : 'Uniform:'}
                              </span>
                              <input
                                type="range"
                                min="0.1"
                                max="3.5"
                                step="0.05"
                                value={uniformScale}
                                onChange={(e) => handleUniformScaleChange(parseFloat(e.target.value) || 1)}
                                className="flex-1 accent-gray-700 cursor-pointer"
                              />
                              <input
                                type="number"
                                min="0.05"
                                max="10"
                                step="0.05"
                                value={uniformScale}
                                onChange={(e) => handleUniformScaleChange(parseFloat(e.target.value) || 1)}
                                className="w-14 border border-gray-400 px-1 py-0.5 text-center text-xs bg-white font-mono"
                              />
                              <span className="text-gray-500 text-[11px]">x</span>
                            </div>

                            {/* Preset Scale Buttons */}
                            <div className="flex items-center gap-1 flex-wrap text-[11px]">
                              <span className="text-gray-500 mr-1 text-[10px]">
                                {language === 'pt' ? 'Atalhos:' : 'Presets:'}
                              </span>
                              {[0.5, 0.8, 1.0, 1.2, 1.5, 2.0].map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => handleUniformScaleChange(preset)}
                                  className={`px-1.5 py-0.5 border text-[10px] font-mono cursor-pointer ${
                                    Math.abs(uniformScale - preset) < 0.02 && lockUniformScale
                                      ? 'border-gray-600 bg-gray-300 font-bold text-black'
                                      : 'border-gray-300 bg-[#f0f0f0] hover:bg-[#e4e4e4] text-gray-700'
                                  }`}
                                >
                                  {preset}x
                                </button>
                              ))}
                            </div>

                            {/* Separate Axes (Scale X, Y, Z) if unlocked */}
                            {!lockUniformScale && (
                              <div className="pt-2 border-t border-gray-200 space-y-1.5 bg-[#fbfbfb] p-2">
                                <div className="flex items-center gap-2 text-[11px]">
                                  <span className="w-20 text-gray-600">
                                    {language === 'pt' ? 'Largura (X):' : 'Width (X):'}
                                  </span>
                                  <input
                                    type="range"
                                    min="0.1"
                                    max="3.5"
                                    step="0.05"
                                    value={scaleX}
                                    onChange={(e) => setScaleX(parseFloat(e.target.value) || 1)}
                                    className="flex-1 accent-gray-700 cursor-pointer"
                                  />
                                  <span className="w-10 text-right font-mono text-[11px]">{scaleX.toFixed(2)}x</span>
                                </div>
                                <div className="flex items-center gap-2 text-[11px]">
                                  <span className="w-20 text-gray-600">
                                    {language === 'pt' ? 'Altura (Y):' : 'Height (Y):'}
                                  </span>
                                  <input
                                    type="range"
                                    min="0.1"
                                    max="3.5"
                                    step="0.05"
                                    value={scaleY}
                                    onChange={(e) => setScaleY(parseFloat(e.target.value) || 1)}
                                    className="flex-1 accent-gray-700 cursor-pointer"
                                  />
                                  <span className="w-10 text-right font-mono text-[11px]">{scaleY.toFixed(2)}x</span>
                                </div>
                                <div className="flex items-center gap-2 text-[11px]">
                                  <span className="w-20 text-gray-600">
                                    {language === 'pt' ? 'Profund. (Z):' : 'Depth (Z):'}
                                  </span>
                                  <input
                                    type="range"
                                    min="0.1"
                                    max="3.5"
                                    step="0.05"
                                    value={scaleZ}
                                    onChange={(e) => setScaleZ(parseFloat(e.target.value) || 1)}
                                    className="flex-1 accent-gray-700 cursor-pointer"
                                  />
                                  <span className="w-10 text-right font-mono text-[11px]">{scaleZ.toFixed(2)}x</span>
                                </div>
                              </div>
                            )}
                          </div>

                          {/* 2. Position / Offset Section */}
                          <div className="border border-gray-300 bg-white p-2.5 space-y-2">
                            <div className="text-[11px] font-bold text-gray-700">
                              {language === 'pt' ? 'Posição / Encaixe na Cabeça (Offset):' : 'Position / Fit on Head (Offset):'}
                            </div>

                            {/* Offset Y (Height - Most crucial) */}
                            <div className="space-y-0.5">
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="text-gray-700">
                                  {language === 'pt' ? 'Altura (Y - Cima / Baixo):' : 'Height (Y - Up / Down):'}
                                </span>
                                <span className="font-mono text-gray-600 font-bold">{offsetY.toFixed(2)}</span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setOffsetY((v) => Math.round((v - 0.05) * 100) / 100)}
                                  className="px-2 py-0.5 border border-gray-400 bg-[#f0f0f0] hover:bg-[#e4e4e4] text-gray-800 text-[11px] cursor-pointer"
                                  title={language === 'pt' ? 'Descer chapéu' : 'Lower hat'}
                                >
                                  ▼ {language === 'pt' ? 'Descer' : 'Down'}
                                </button>
                                <input
                                  type="range"
                                  min="-2.5"
                                  max="2.5"
                                  step="0.02"
                                  value={offsetY}
                                  onChange={(e) => setOffsetY(parseFloat(e.target.value) || 0)}
                                  className="flex-1 accent-gray-700 cursor-pointer"
                                />
                                <button
                                  type="button"
                                  onClick={() => setOffsetY((v) => Math.round((v + 0.05) * 100) / 100)}
                                  className="px-2 py-0.5 border border-gray-400 bg-[#f0f0f0] hover:bg-[#e4e4e4] text-gray-800 text-[11px] cursor-pointer"
                                  title={language === 'pt' ? 'Subir chapéu' : 'Raise hat'}
                                >
                                  ▲ {language === 'pt' ? 'Subir' : 'Up'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setOffsetY(0)}
                                  className="px-1 text-[11px] text-[#0055b3] hover:underline cursor-pointer"
                                >
                                  0
                                </button>
                              </div>
                            </div>

                            {/* Frente/Trás (Z) & Esquerda/Direita (X) */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-gray-100">
                              {/* Offset Z (Depth) */}
                              <div>
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="text-gray-700">
                                    {language === 'pt' ? 'Frente / Trás (Z):' : 'Forward / Back (Z):'}
                                  </span>
                                  <span className="font-mono text-gray-600 font-bold">{offsetZ.toFixed(2)}</span>
                                </div>
                                <div className="flex items-center gap-1">
                                  <input
                                    type="range"
                                    min="-2.0"
                                    max="2.0"
                                    step="0.02"
                                    value={offsetZ}
                                    onChange={(e) => setOffsetZ(parseFloat(e.target.value) || 0)}
                                    className="flex-1 accent-gray-700 cursor-pointer"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setOffsetZ(0)}
                                    className="text-[10px] text-[#0055b3] hover:underline px-1 cursor-pointer"
                                  >
                                    0
                                  </button>
                                </div>
                              </div>

                              {/* Offset X (Horizontal) */}
                              <div>
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="text-gray-700">
                                    {language === 'pt' ? 'Esquerda / Direita (X):' : 'Left / Right (X):'}
                                  </span>
                                  <span className="font-mono text-gray-600 font-bold">{offsetX.toFixed(2)}</span>
                                </div>
                                <div className="flex items-center gap-1">
                                  <input
                                    type="range"
                                    min="-2.0"
                                    max="2.0"
                                    step="0.02"
                                    value={offsetX}
                                    onChange={(e) => setOffsetX(parseFloat(e.target.value) || 0)}
                                    className="flex-1 accent-gray-700 cursor-pointer"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setOffsetX(0)}
                                    className="text-[10px] text-[#0055b3] hover:underline px-1 cursor-pointer"
                                  >
                                    0
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>

                          {/* 3. Rotation Section */}
                          <div className="border border-gray-300 bg-white p-2.5 space-y-2">
                            <div className="text-[11px] font-bold text-gray-700">
                              {language === 'pt' ? 'Rotação e Giro (Graus):' : 'Rotation & Angles:'}
                            </div>

                            {/* Rotation Y (Yaw / Spin) */}
                            <div className="space-y-0.5">
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="text-gray-700">
                                  {language === 'pt' ? 'Giro Horizontal (Y):' : 'Horizontal Spin (Y):'}
                                </span>
                                <span className="font-mono text-gray-600 font-bold">{rotY}°</span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="range"
                                  min="-180"
                                  max="180"
                                  step="5"
                                  value={rotY}
                                  onChange={(e) => setRotY(parseInt(e.target.value) || 0)}
                                  className="flex-1 accent-gray-700 cursor-pointer"
                                />
                                <div className="flex items-center gap-1">
                                  {[0, 90, 180, -90].map((deg) => (
                                    <button
                                      key={deg}
                                      type="button"
                                      onClick={() => setRotY(deg)}
                                      className={`px-1.5 py-0.5 border text-[10px] font-mono cursor-pointer ${
                                        rotY === deg
                                          ? 'border-gray-600 bg-gray-300 font-bold text-black'
                                          : 'border-gray-300 bg-[#f0f0f0] hover:bg-[#e4e4e4] text-gray-700'
                                      }`}
                                    >
                                      {deg}°
                                    </button>
                                  ))}
                                </div>
                              </div>
                            </div>

                            {/* Tilt X and Z */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-gray-100">
                              {/* Rotation X (Pitch) */}
                              <div>
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="text-gray-700">
                                    {language === 'pt' ? 'Inclinação Frente/Trás (X):' : 'Tilt Front/Back (X):'}
                                  </span>
                                  <span className="font-mono text-gray-600 font-bold">{rotX}°</span>
                                </div>
                                <div className="flex items-center gap-1">
                                  <input
                                    type="range"
                                    min="-180"
                                    max="180"
                                    step="5"
                                    value={rotX}
                                    onChange={(e) => setRotX(parseInt(e.target.value) || 0)}
                                    className="flex-1 accent-gray-700 cursor-pointer"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setRotX(0)}
                                    className="text-[10px] text-[#0055b3] hover:underline px-1 cursor-pointer"
                                  >
                                    0°
                                  </button>
                                </div>
                              </div>

                              {/* Rotation Z (Roll) */}
                              <div>
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="text-gray-700">
                                    {language === 'pt' ? 'Inclinação Lateral (Z):' : 'Tilt Side to Side (Z):'}
                                  </span>
                                  <span className="font-mono text-gray-600 font-bold">{rotZ}°</span>
                                </div>
                                <div className="flex items-center gap-1">
                                  <input
                                    type="range"
                                    min="-180"
                                    max="180"
                                    step="5"
                                    value={rotZ}
                                    onChange={(e) => setRotZ(parseInt(e.target.value) || 0)}
                                    className="flex-1 accent-gray-700 cursor-pointer"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setRotZ(0)}
                                    className="text-[10px] text-[#0055b3] hover:underline px-1 cursor-pointer"
                                  >
                                    0°
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="pt-2">
                    <button
                      type="submit"
                      disabled={isUploading}
                      className="bg-[#b83800] hover:bg-[#a03000] text-white font-bold text-sm px-6 py-1.5 rounded-none shadow-none transition-all active:translate-y-px disabled:opacity-50 cursor-pointer"
                    >
                      {isUploading
                        ? language === 'pt' ? 'Enviando...' : 'Uploading...'
                        : 'Upload'}
                    </button>
                  </div>
                </>
              ) : currentCategory === 'shirts' ? (
                /* Complete Shirt (shirtv2) Dedicated Upload UI */
                <>
                  {/* Template File Selector */}
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                    <span className="sm:w-32 text-gray-700 font-medium">
                      {language === 'pt' ? 'Arquivo do Template:' : 'Template Image:'}
                    </span>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/jpg"
                      onChange={handleFileSelect}
                      className="text-xs file:mr-2 file:py-1 file:px-2.5 file:border file:border-gray-400 file:text-xs file:bg-gray-100 file:hover:bg-gray-200 file:cursor-pointer"
                    />
                  </div>

                  {/* Wrong resolution warning only */}
                  {imageDims && !isShirtTemplateSize(imageDims.w, imageDims.h) && (
                    <div className="flex items-center gap-2 text-[11px] sm:pl-34">
                      <span className="text-red-700 bg-red-50 border border-red-300 px-2 py-0.5 font-semibold">
                        {language === 'pt'
                          ? 'Só aceita as resoluções 448×128, 896×256 ou 1792×512 px.'
                          : 'Only 448×128, 896×256 or 1792×512 px resolutions are accepted.'}
                      </span>
                    </div>
                  )}

                  {/* Shirt Name */}
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                    <span className="sm:w-32 text-gray-700 font-medium">{meta.nameLabel}:</span>
                    <input
                      type="text"
                      value={itemName}
                      onChange={(e) => setItemName(e.target.value)}
                      maxLength={50}
                      placeholder={language === 'pt' ? 'Ex: Jaqueta Azul Brickla' : 'e.g. Blue Brickla Jacket'}
                      className="border border-gray-400 px-2 py-1 text-xs w-full sm:w-80 bg-white outline-none focus:border-blue-600"
                    />
                  </div>

                  {/* Description */}
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                    <span className="sm:w-32 text-gray-700 font-medium">
                      {language === 'pt' ? 'Descrição:' : 'Description:'}
                    </span>
                    <input
                      type="text"
                      value={itemDescription}
                      onChange={(e) => setItemDescription(e.target.value)}
                      maxLength={200}
                      className="border border-gray-400 px-2 py-1 text-xs w-full sm:w-80 bg-white outline-none focus:border-blue-600"
                    />
                  </div>

                  {/* Price */}
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                    <span className="sm:w-32 text-gray-700 font-medium">
                      {language === 'pt' ? 'Preço (B$):' : 'Price (B$):'}
                    </span>
                    <input
                      type="number"
                      min="0"
                      max="100000"
                      value={itemPrice}
                      onChange={(e) => setItemPrice(Math.max(0, parseInt(e.target.value) || 0))}
                      className="border border-gray-400 px-2 py-1 text-xs w-28 bg-white outline-none focus:border-blue-600"
                    />
                    <span className="text-gray-500 text-[11px]">
                      {language === 'pt' ? '(0 para Grátis)' : '(0 for Free)'}
                    </span>
                  </div>

                  {/* Live 3D & Flat Template Preview */}
                  {filePreviewUrl && (
                    <div className="border border-gray-300 bg-[#f8f8f8] p-3 space-y-2">
                      <div className="text-[11px] font-bold text-gray-700">
                        {language === 'pt' ? 'Prévia' : 'Preview'}
                      </div>
                      <div className="flex flex-col sm:flex-row items-center gap-4">
                        <div className="w-36 h-36 bg-white border border-gray-300 shrink-0">
                          <Avatar3D
                            avatar={buildShirtV2MannequinAvatar(filePreviewUrl)}
                            isInteractive={true}
                          />
                        </div>
                        <div className="flex-1 w-full">
                          <div className="text-[10px] text-gray-500 mb-1">
                            {language === 'pt' ? 'Imagem do template:' : 'Template image:'}
                          </div>
                          <img
                            src={filePreviewUrl}
                            alt="Template Preview"
                            className="max-h-24 w-auto object-contain border border-gray-300 bg-white p-1"
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="pt-2">
                    <button
                      type="submit"
                      disabled={isUploading}
                      className="bg-[#b83800] hover:bg-[#a03000] text-white font-bold text-sm px-7 py-1.5 rounded-none shadow-none transition-all active:translate-y-px disabled:opacity-50 cursor-pointer"
                    >
                      {isUploading
                        ? language === 'pt' ? 'Enviando...' : 'Uploading...'
                        : language === 'pt' ? 'Criar Camisa' : 'Upload Shirt'}
                    </button>
                  </div>
                </>
              ) : currentCategory === 'tshirts' ? (
                /* Classic T-Shirt Dedicated Upload UI */
                <>
                  {/* Graphic File Selector */}
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                    <span className="sm:w-32 text-gray-700 font-medium">
                      {language === 'pt' ? 'Imagem da Estampa:' : 'Graphic Image:'}
                    </span>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/jpg"
                      onChange={handleFileSelect}
                      className="text-xs file:mr-2 file:py-1 file:px-2.5 file:border file:border-gray-400 file:text-xs file:bg-gray-100 file:hover:bg-gray-200 file:cursor-pointer"
                    />
                  </div>

                  {/* T-Shirt Name */}
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                    <span className="sm:w-32 text-gray-700 font-medium">{meta.nameLabel}:</span>
                    <input
                      type="text"
                      value={itemName}
                      onChange={(e) => setItemName(e.target.value)}
                      maxLength={50}
                      placeholder={language === 'pt' ? 'Ex: Logo Brickla Clássico' : 'e.g. Classic Brickla Logo'}
                      className="border border-gray-400 px-2 py-1 text-xs w-full sm:w-80 bg-white outline-none focus:border-blue-600"
                    />
                  </div>

                  {/* Description */}
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                    <span className="sm:w-32 text-gray-700 font-medium">
                      {language === 'pt' ? 'Descrição:' : 'Description:'}
                    </span>
                    <input
                      type="text"
                      value={itemDescription}
                      onChange={(e) => setItemDescription(e.target.value)}
                      maxLength={200}
                      className="border border-gray-400 px-2 py-1 text-xs w-full sm:w-80 bg-white outline-none focus:border-blue-600"
                    />
                  </div>

                  {/* Price */}
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                    <span className="sm:w-32 text-gray-700 font-medium">
                      {language === 'pt' ? 'Preço (B$):' : 'Price (B$):'}
                    </span>
                    <input
                      type="number"
                      min="0"
                      max="100000"
                      value={itemPrice}
                      onChange={(e) => setItemPrice(Math.max(0, parseInt(e.target.value) || 0))}
                      className="border border-gray-400 px-2 py-1 text-xs w-28 bg-white outline-none focus:border-blue-600"
                    />
                    <span className="text-gray-500 text-[11px]">
                      {language === 'pt' ? '(0 para Grátis)' : '(0 for Free)'}
                    </span>
                  </div>

                  {/* Chest Preview */}
                  {filePreviewUrl && (
                    <div className="flex items-center gap-4 border border-gray-300 bg-[#f8f8f8] p-3">
                      <div className="w-24 h-24 bg-[#1B1B1B] border border-gray-400 flex items-center justify-center p-1 shrink-0">
                        <img
                          src={filePreviewUrl}
                          alt="T-Shirt Chest Preview"
                          className="w-full h-full object-contain"
                        />
                      </div>
                      <div className="text-[11px] text-gray-600 space-y-1">
                        <div className="font-bold text-gray-800">
                          {language === 'pt' ? 'Pré-visualização no Tronco' : 'Torso Front Preview'}
                        </div>
                        {imageDims && (
                          <div>{imageDims.w}×{imageDims.h} px</div>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="pt-2">
                    <button
                      type="submit"
                      disabled={isUploading}
                      className="bg-[#b83800] hover:bg-[#a03000] text-white font-bold text-sm px-7 py-1.5 rounded-none shadow-none transition-all active:translate-y-px disabled:opacity-50 cursor-pointer"
                    >
                      {isUploading
                        ? language === 'pt' ? 'Enviando...' : 'Uploading...'
                        : language === 'pt' ? 'Criar T-Shirt' : 'Upload T-Shirt'}
                    </button>
                  </div>
                </>
              ) : (
                /* Standard upload form for Faces, Decals, Audio, Models */
                <>
                  {/* File Selector */}
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                    <span className="sm:w-28 text-gray-700 font-medium">
                      {language === 'pt' ? 'Encontrar arquivo:' : 'Find your file:'}
                    </span>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept={
                        currentCategory === 'faces' || currentCategory === 'decals'
                          ? 'image/png,image/jpeg,image/jpg'
                          : currentCategory === 'audio'
                          ? 'audio/mp3,audio/ogg,audio/wav,audio/mpeg'
                          : currentCategory === 'models'
                          ? '.glb,.obj'
                          : '*/*'
                      }
                      onChange={handleFileSelect}
                      className="text-xs file:mr-2 file:py-1 file:px-2.5 file:border file:border-gray-400 file:text-xs file:bg-gray-100 file:hover:bg-gray-200 file:cursor-pointer"
                    />
                  </div>

                  {/* Item Name */}
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                    <span className="sm:w-28 text-gray-700 font-medium">{meta.nameLabel}:</span>
                    <input
                      type="text"
                      value={itemName}
                      onChange={(e) => setItemName(e.target.value)}
                      maxLength={50}
                      className="border border-gray-400 px-2 py-1 text-xs w-full sm:w-80 bg-white outline-none focus:border-blue-600"
                    />
                  </div>

                  {/* Description */}
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                    <span className="sm:w-28 text-gray-700 font-medium">
                      {language === 'pt' ? 'Descrição:' : 'Description:'}
                    </span>
                    <input
                      type="text"
                      value={itemDescription}
                      onChange={(e) => setItemDescription(e.target.value)}
                      maxLength={200}
                      className="border border-gray-400 px-2 py-1 text-xs w-full sm:w-80 bg-white outline-none focus:border-blue-600"
                    />
                  </div>

                  {/* Price input for Faces */}
                  {currentCategory === 'faces' && (
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                      <span className="sm:w-28 text-gray-700 font-medium">
                        {language === 'pt' ? 'Preço (B$):' : 'Price (B$):'}
                      </span>
                      <input
                        type="number"
                        min="0"
                        max="100000"
                        value={itemPrice}
                        onChange={(e) => setItemPrice(Math.max(0, parseInt(e.target.value) || 0))}
                        className="border border-gray-400 px-2 py-1 text-xs w-28 bg-white outline-none focus:border-blue-600"
                      />
                      <span className="text-gray-500 text-[11px]">
                        {language === 'pt' ? '(0 para Grátis)' : '(0 for Free)'}
                      </span>
                    </div>
                  )}

                  {/* Audio Preview if audio selected */}
                  {currentCategory === 'audio' && selectedFile && (
                    <div className="flex items-center gap-3 p-2 bg-gray-50 border border-gray-300 max-w-sm text-xs">
                      <FileAudio size={20} className="text-blue-600" />
                      <span className="truncate flex-1 font-medium">{selectedFile.name}</span>
                      <audio
                        ref={audioPreviewRef}
                        src={filePreviewUrl || (selectedFile ? URL.createObjectURL(selectedFile) : '')}
                        onEnded={() => setIsPlayingAudioPreview(false)}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!audioPreviewRef.current) return;
                          if (isPlayingAudioPreview) {
                            audioPreviewRef.current.pause();
                            setIsPlayingAudioPreview(false);
                          } else {
                            audioPreviewRef.current.play().then(() => setIsPlayingAudioPreview(true));
                          }
                        }}
                        className="p-1 border border-gray-300 hover:bg-gray-200 bg-white"
                      >
                        {isPlayingAudioPreview ? <Pause size={14} /> : <Play size={14} />}
                      </button>
                    </div>
                  )}

                  {/* Image Preview if image selected */}
                  {filePreviewUrl && (currentCategory === 'faces' || currentCategory === 'decals') && (
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-gray-500 font-medium">
                        {language === 'pt' ? 'Pré-visualização:' : 'Preview:'}
                      </span>
                      <img
                        src={filePreviewUrl}
                        alt="Preview"
                        className="w-16 h-16 object-contain border border-gray-300 bg-white p-1"
                      />
                    </div>
                  )}

                  {/* Upload Button matching the orange-brown button in screenshot */}
                  <div className="pt-2">
                    <button
                      type="submit"
                      disabled={isUploading}
                      className="bg-[#b83800] hover:bg-[#a03000] text-white font-bold text-sm px-7 py-1.5 rounded-none shadow-none transition-all active:translate-y-px disabled:opacity-50 cursor-pointer"
                    >
                      {isUploading
                        ? language === 'pt' ? 'Enviando...' : 'Uploading...'
                        : 'Upload'}
                    </button>
                  </div>
                </>
              )}
            </form>

            {/* CREATED ITEMS SECTION */}
            <h2 className="text-2xl font-normal text-[#222222] mt-10 mb-4 tracking-tight border-b border-gray-200 pb-2">
              {meta.sectionTitle}
            </h2>

            {/* Items List */}
            {categoryItems.length === 0 ? (
              <div className="py-12 text-center text-xs text-gray-500 italic bg-gray-50/50 border border-dashed border-gray-200">
                {language === 'pt'
                  ? `Você ainda não criou nenhum item nesta categoria.`
                  : `You haven't created any items in this category yet.`}
              </div>
            ) : (
              <div className="space-y-0 divide-y divide-gray-200">
                {categoryItems.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-col sm:flex-row items-start sm:items-center justify-between py-3.5 px-2 hover:bg-gray-50/70 transition-colors gap-3"
                  >
                    {/* Left: Thumbnail & Details */}
                    <div className="flex items-center gap-4 flex-1 min-w-0">
                      {/* Thumbnail Container */}
                      <div className="w-16 h-16 bg-[#e5e5e5] border border-gray-300 flex items-center justify-center shrink-0 overflow-hidden relative">
                        {item.isHat ? (
                          item.rawItem?.thumbnailUrl ? (
                            <img
                              src={item.rawItem.thumbnailUrl}
                              alt={item.name}
                              className="w-full h-full object-contain p-0.5 bg-white"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <div className="w-full h-full p-0.5 bg-transparent">
                              <Avatar3D
                                avatar={buildHatMannequinAvatar(item.rawItem || {})}
                                isInteractive={false}
                              />
                            </div>
                          )
                        ) : (item as any).isShirtV2 ? (
                          item.rawItem?.thumbnailUrl ? (
                            <img
                              src={item.rawItem.thumbnailUrl}
                              alt={item.name}
                              className="w-full h-full object-contain p-0.5 bg-white"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <div className="w-full h-full p-0.5 bg-white">
                              <Avatar3D
                                avatar={buildShirtV2MannequinAvatar(item.thumbnail)}
                                isInteractive={false}
                              />
                            </div>
                          )
                        ) : item.isModel || (item.rawItem && (item.rawItem.modelUrl || (item.rawItem.modelData && item.rawItem.modelData.length > 0))) ? (
                          <div className="w-full h-full p-0.5 bg-transparent">
                            <Model3DViewer
                              url={item.url || item.rawItem?.modelUrl}
                              blocks={item.rawItem?.modelData}
                              scale={item.rawItem?.modelScale}
                              offset={item.rawItem?.modelOffset}
                              rotation={item.rawItem?.modelRotation}
                              isInteractive={true}
                              autoRotate={true}
                              fallbackImage={item.thumbnail}
                            />
                          </div>
                        ) : item.thumbnail ? (
                          <img
                            src={item.thumbnail}
                            alt={item.name}
                            className="w-full h-full object-contain p-0.5"
                            onError={(e) => {
                              (e.target as HTMLImageElement).src = CATALOG_PLACEHOLDER_IMAGE;
                            }}
                          />
                        ) : item.isAudio ? (
                          <div className="flex flex-col items-center justify-center text-gray-600">
                            <Music size={24} />
                          </div>
                        ) : (
                          <img
                            src={CATALOG_PLACEHOLDER_IMAGE}
                            alt={item.name}
                            className="w-full h-full object-contain p-0.5"
                          />
                        )}
                      </div>

                      {/* Info & Status */}
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          {item.isPlace ? (
                            <button
                              onClick={() => navigate(`${routePrefix}/games/${item.sequentialId || item.id}`)}
                              className="font-bold text-sm text-[#0055b3] hover:underline cursor-pointer truncate text-left"
                            >
                              {item.name}
                            </button>
                          ) : item.isCatalog ? (
                            <button
                              onClick={() => navigate(`${routePrefix}/catalog/${item.sequentialId || item.id}`)}
                              className="font-bold text-sm text-[#0055b3] hover:underline cursor-pointer truncate text-left"
                            >
                              {item.name}
                            </button>
                          ) : (
                            <span className="font-bold text-sm text-[#0055b3] truncate block text-left">
                              {item.name}
                            </span>
                          )}

                          {copiedId === String(item.sequentialId || item.id) && (
                            <span className="text-[10px] bg-green-100 text-green-700 px-1 py-0.5 rounded font-bold">
                              {language === 'pt' ? 'Copiado!' : 'Copied!'}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500">

                          <span>
                            {language === 'pt' ? 'Atualizado:' : 'Updated:'}{' '}
                            {formatDevelopDate(item.createdAt)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Middle: Sales & Price (matching reference image) */}
                    <div className="text-left sm:text-right text-xs text-gray-600 shrink-0 space-y-0.5 sm:px-4">
                      <div>
                        {item.isPlace
                          ? `${language === 'pt' ? 'Visitas:' : 'Visits:'} `
                          : 'Total Sales: '}
                        <span className="font-semibold text-gray-800">{item.sales}</span>
                      </div>
                      {!item.isPlace && (
                        <div className="flex items-center sm:justify-end gap-1">
                          Price:{' '}
                          <span className="font-semibold text-[#0055b3] flex items-center gap-0.5">
                            <span className="text-xs font-bold">B$</span>
                            {item.price}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Right: Gear Dropdown Button [ ⚙️ ▼ ] */}
                    <div className="relative shrink-0 gear-dropdown-container">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenGearId(openGearId === item.id ? null : item.id);
                        }}
                        className="border border-gray-400 bg-gradient-to-b from-gray-50 to-gray-200 hover:from-gray-100 hover:to-gray-300 active:from-gray-300 active:to-gray-200 px-2.5 py-1 text-xs text-gray-700 flex items-center gap-1.5 shadow-xs cursor-pointer rounded-none"
                        title="Configure"
                      >
                        <Settings size={13} className="text-gray-700" />
                        <span className="text-[9px]">▼</span>
                      </button>

                      {/* Dropdown Menu */}
                      {openGearId === item.id && (
                        <div className="absolute right-0 top-full mt-1 w-44 bg-white border border-gray-300 shadow-md z-30 py-1 text-xs divide-y divide-gray-100">
                          {/* Places Specific Actions */}
                          {item.isPlace && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenGearId(null);
                                  editNativeGameInStudio(item.rawItem, profile.uid);
                                }}
                                className="w-full text-left px-3 py-1.5 hover:bg-gray-100 flex items-center gap-2 font-medium"
                              >
                                <Gamepad2 size={13} className="text-blue-600" />
                                {language === 'pt' ? 'Editar no Studio' : 'Edit in Studio'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenGearId(null);
                                  navigate(`${routePrefix}/games/${item.sequentialId || item.id}`);
                                }}
                                className="w-full text-left px-3 py-1.5 hover:bg-gray-100 flex items-center gap-2"
                              >
                                <ExternalLink size={13} />
                                {language === 'pt' ? 'Ver Página' : 'View Page'}
                              </button>
                            </>
                          )}

                          {/* Catalog Specific Actions */}
                          {item.isCatalog && (
                            <button
                              type="button"
                              onClick={() => {
                                setOpenGearId(null);
                                navigate(`${routePrefix}/catalog/${item.sequentialId || item.id}`);
                              }}
                              className="w-full text-left px-3 py-1.5 hover:bg-gray-100 flex items-center gap-2"
                            >
                              <ExternalLink size={13} />
                              {language === 'pt' ? 'Ver no Catálogo' : 'View in Catalog'}
                            </button>
                          )}

                          {/* Audio Play/Pause */}
                          {item.isAudio && (item as any).url && (
                            <button
                              type="button"
                              onClick={() => {
                                handleToggleAudio((item as any).url, item.id);
                              }}
                              className="w-full text-left px-3 py-1.5 hover:bg-gray-100 flex items-center gap-2"
                            >
                              {playingAssetId === item.id ? (
                                <>
                                  <Pause size={13} className="text-amber-600" />
                                  {language === 'pt' ? 'Pausar Áudio' : 'Pause Audio'}
                                </>
                              ) : (
                                <>
                                  <Play size={13} className="text-green-600" />
                                  {language === 'pt' ? 'Ouvir Áudio' : 'Play Audio'}
                                </>
                              )}
                            </button>
                          )}

                          {/* Copy ID */}
                          <button
                            type="button"
                            onClick={() => {
                              handleCopyId(item.sequentialId || item.id);
                              setOpenGearId(null);
                            }}
                            className="w-full text-left px-3 py-1.5 hover:bg-gray-100 flex items-center gap-2"
                          >
                            <Copy size={13} />
                            {language === 'pt' ? 'Copiar ID' : 'Copy Asset ID'}
                          </button>

                          {/* Configure */}
                          <button
                            type="button"
                            onClick={() => {
                              handleOpenConfig(item);
                            }}
                            className="w-full text-left px-3 py-1.5 hover:bg-gray-100 flex items-center gap-2 text-gray-800"
                          >
                            <Edit3 size={13} />
                            {language === 'pt' ? 'Configurar' : 'Configure'}
                          </button>

                          {/* Delete Item */}
                          <button
                            type="button"
                            onClick={() => {
                              handleDeleteItem(item.collection, item.id, item.name);
                            }}
                            className="w-full text-left px-3 py-1.5 hover:bg-red-50 text-red-600 flex items-center gap-2"
                          >
                            <Trash2 size={13} />
                            {language === 'pt' ? 'Excluir' : 'Delete'}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* COMMUNITY LIBRARY TAB */
        <div className="bg-white border border-gray-200 p-6 shadow-xs">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6 border-b border-gray-200 pb-4">
            <div>
              <h2 className="text-xl font-bold text-gray-800">
                {language === 'pt' ? 'Biblioteca da comunidade' : 'Community Library'}
              </h2>
            </div>

            {/* Filter buttons */}
            <div className="flex items-center gap-1 bg-gray-100 p-1 border border-gray-300 text-xs">
              <button
                onClick={() => setLibraryFilter('all')}
                className={`px-3 py-1 font-bold ${
                  libraryFilter === 'all' ? 'bg-white shadow-xs text-blue-600' : 'text-gray-600'
                }`}
              >
                {language === 'pt' ? 'Todos' : 'All'}
              </button>
              <button
                onClick={() => setLibraryFilter('audio')}
                className={`px-3 py-1 font-bold ${
                  libraryFilter === 'audio' ? 'bg-white shadow-xs text-blue-600' : 'text-gray-600'
                }`}
              >
                {language === 'pt' ? 'Áudios' : 'Audio'}
              </button>
              <button
                onClick={() => setLibraryFilter('image')}
                className={`px-3 py-1 font-bold ${
                  libraryFilter === 'image' ? 'bg-white shadow-xs text-blue-600' : 'text-gray-600'
                }`}
              >
                {language === 'pt' ? 'Imagens' : 'Images'}
              </button>
              <button
                onClick={() => setLibraryFilter('model')}
                className={`px-3 py-1 font-bold ${
                  libraryFilter === 'model' ? 'bg-white shadow-xs text-blue-600' : 'text-gray-600'
                }`}
              >
                {language === 'pt' ? 'Modelos' : 'Models'}
              </button>
            </div>
          </div>

          {/* Search bar */}
          <div className="mb-6 max-w-md relative">
            <input
              type="text"
              placeholder={language === 'pt' ? 'Buscar na biblioteca por nome ou ID...' : 'Search library by name or ID...'}
              value={librarySearch}
              onChange={(e) => setLibrarySearch(e.target.value)}
              className="w-full border border-gray-300 px-3 py-1.5 pl-8 text-xs bg-white outline-none focus:border-blue-600"
            />
            <Search size={14} className="absolute left-2.5 top-2.5 text-gray-400" />
          </div>

          {/* Library Grid */}
          {loadingLibrary ? (
            <div className="py-20 text-center text-xs text-gray-500">
              {language === 'pt' ? 'Carregando biblioteca...' : 'Loading library...'}
            </div>
          ) : filteredLibraryAssets.length === 0 ? (
            <div className="py-20 text-center text-xs text-gray-500 italic">
              {language === 'pt' ? 'Nenhum recurso encontrado na biblioteca.' : 'No assets found in the library.'}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
              {filteredLibraryAssets.map((asset) => (
                <div
                  key={asset.id}
                  className="border border-gray-300 p-2.5 bg-gray-50/50 hover:bg-gray-100 transition-colors flex flex-col justify-between"
                >
                  <div>
                    {/* Thumbnail */}
                    <div className="aspect-square bg-white border border-gray-200 flex items-center justify-center p-1 mb-2 relative overflow-hidden">
                      {asset.fileType === 'image' ? (
                        <img
                          src={asset.url}
                          alt={asset.name}
                          className="w-full h-full object-contain"
                          loading="lazy"
                        />
                      ) : asset.fileType === 'audio' ? (
                        <div className="flex flex-col items-center justify-center text-gray-600 gap-1">
                          <Music size={32} className="text-blue-600" />
                          <button
                            type="button"
                            onClick={() => handleToggleAudio(asset.url, asset.id || '')}
                            className="mt-1 p-1 bg-gray-100 hover:bg-gray-200 rounded border border-gray-300"
                          >
                            {playingAssetId === asset.id ? <Pause size={14} /> : <Play size={14} />}
                          </button>
                        </div>
                      ) : (
                        <div className="w-full h-full p-0.5 bg-transparent">
                          <Model3DViewer
                            url={asset.url}
                            isInteractive={true}
                            autoRotate={true}
                          />
                        </div>
                      )}
                    </div>

                    <div className="font-bold text-xs text-blue-600 hover:underline truncate mb-0.5">
                      {asset.name}
                    </div>
                    <div className="text-[10px] text-gray-500 truncate">
                      {language === 'pt' ? 'Por: ' : 'By: '}{asset.creator}
                    </div>
                  </div>

                  <div className="mt-3 pt-2 border-t border-gray-200 flex items-center justify-between text-[11px]">
                    <button
                      type="button"
                      onClick={() => handleCopyId(asset.sequentialId)}
                      className="text-[#0055b3] hover:underline flex items-center gap-1 font-semibold"
                    >
                      <Copy size={11} />
                      {copiedId === String(asset.sequentialId) ? (
                        <span className="text-green-600">{language === 'pt' ? 'Copiado!' : 'Copied!'}</span>
                      ) : (
                        <span>ID</span>
                      )}
                    </button>

                    {asset.fileType === 'audio' && (
                      <button
                        type="button"
                        onClick={() => handleToggleAudio(asset.url, asset.id || '')}
                        className="text-gray-600 hover:text-black"
                      >
                        {playingAssetId === asset.id ? <Pause size={13} /> : <Play size={13} />}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* CONFIGURE MODAL */}
      {configItem && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className={`bg-white border border-gray-400 p-6 w-full ${configItem.type === 'hat' && configItem.modelUrl ? 'max-w-2xl max-h-[92vh] overflow-y-auto' : 'max-w-md'} shadow-xl`}>
            <div className="flex justify-between items-center border-b border-gray-200 pb-2 mb-4">
              <h3 className="font-bold text-sm text-gray-800">
                {language === 'pt' ? 'Configurar Item' : 'Configure Item'}
              </h3>
              <button
                type="button"
                onClick={() => setConfigItem(null)}
                className="text-gray-400 hover:text-gray-600"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveConfig} className="space-y-4 text-xs">
              <div>
                <label className="block font-medium text-gray-700 mb-1">
                  {language === 'pt' ? 'Nome do Item:' : 'Item Name:'}
                </label>
                <input
                  type="text"
                  value={configItem.name}
                  onChange={(e) => setConfigItem({ ...configItem, name: e.target.value })}
                  maxLength={50}
                  required
                  className="w-full border border-gray-400 px-2 py-1 outline-none focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block font-medium text-gray-700 mb-1">
                  {language === 'pt' ? 'Descrição:' : 'Description:'}
                </label>
                <textarea
                  value={configItem.description}
                  onChange={(e) => setConfigItem({ ...configItem, description: e.target.value })}
                  maxLength={250}
                  rows={3}
                  className="w-full border border-gray-400 px-2 py-1 outline-none focus:border-blue-600 resize-none"
                />
              </div>

              {configItem.collection === 'assets' && (
                <>
                  <div>
                    <label className="block font-medium text-gray-700 mb-1">
                      {language === 'pt' ? 'Preço (B$):' : 'Price (B$):'}
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="100000"
                      value={configItem.price ?? 0}
                      onChange={(e) =>
                        setConfigItem({
                          ...configItem,
                          price: Math.max(0, parseInt(e.target.value) || 0),
                        })
                      }
                      className="w-28 border border-gray-400 px-2 py-1 outline-none focus:border-blue-600"
                    />
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="checkbox"
                      id="offSaleCheck"
                      checked={!!configItem.isOffSale}
                      onChange={(e) =>
                        setConfigItem({ ...configItem, isOffSale: e.target.checked })
                      }
                      className="cursor-pointer"
                    />
                    <label htmlFor="offSaleCheck" className="text-gray-700 cursor-pointer">
                      {language === 'pt' ? 'Item Fora de Venda (Off Sale)' : 'Off Sale (cannot be bought)'}
                    </label>
                  </div>

                  {/* Hat Adjustments in Config modal if editing a Hat */}
                  {configItem.type === 'hat' && configItem.modelUrl && cfgHatPreviewAvatar && (
                    <div className="border border-gray-300 bg-[#f8f8f8] p-3 space-y-2.5 mt-2">
                      <div className="flex flex-wrap items-center justify-between border-b border-gray-300 pb-1 gap-2">
                        <div className="text-xs font-bold text-gray-700">
                          {language === 'pt' ? 'Ajustes 3D do Chapéu' : 'Hat 3D Adjustments'}
                        </div>
                        <button
                          type="button"
                          onClick={handleResetCfgHatTransforms}
                          className="text-[11px] text-[#0055b3] hover:underline cursor-pointer bg-transparent border-0 p-0"
                        >
                          {language === 'pt' ? '[Restaurar Padrão]' : '[Reset to Defaults]'}
                        </button>
                      </div>

                      <div className="flex flex-col sm:flex-row gap-3 items-start">
                        {/* 3D Viewport */}
                        <div className="w-full sm:w-44 shrink-0 flex flex-col items-center">
                          <div className="w-full aspect-square bg-white border border-gray-400 select-none">
                            <Avatar3D
                              avatar={cfgHatPreviewAvatar}
                              isInteractive={true}
                              autoRotate={isCfgHatAutoRotating}
                            />
                          </div>
                          <div className="w-full flex items-center justify-between text-[10px] text-gray-600 mt-1 px-0.5">
                            <span className="text-[9px] text-gray-500">
                              {language === 'pt' ? 'Arraste p/ girar' : 'Drag to rotate'}
                            </span>
                            <button
                              type="button"
                              onClick={() => setIsCfgHatAutoRotating(!isCfgHatAutoRotating)}
                              className="text-[#0055b3] hover:underline cursor-pointer text-[9px]"
                            >
                              {isCfgHatAutoRotating
                                ? (language === 'pt' ? '[Pausar]' : '[Pause]')
                                : (language === 'pt' ? '[Girar]' : '[Spin]')}
                            </button>
                          </div>
                        </div>

                        {/* Adjusters */}
                        <div className="flex-1 w-full space-y-2 border border-gray-300 bg-white p-2.5 text-xs">
                          {/* Scale */}
                          <div>
                            <div className="flex items-center justify-between text-[11px] mb-1">
                              <span className="font-bold text-gray-700">
                                {language === 'pt' ? 'Escala Geral:' : 'Uniform Scale:'}
                              </span>
                              <span className="font-mono text-gray-600 font-bold">{cfgUniformScale.toFixed(2)}x</span>
                            </div>
                            <input
                              type="range"
                              min="0.1"
                              max="3.5"
                              step="0.05"
                              value={cfgUniformScale}
                              onChange={(e) => handleCfgUniformScaleChange(parseFloat(e.target.value) || 1)}
                              className="w-full accent-gray-700 cursor-pointer"
                            />
                            <div className="flex items-center gap-1 mt-1 flex-wrap text-[10px]">
                              {[0.5, 0.8, 1.0, 1.2, 1.5, 2.0].map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => handleCfgUniformScaleChange(preset)}
                                  className={`px-1.5 py-0.5 border text-[9px] font-mono cursor-pointer ${
                                    Math.abs(cfgUniformScale - preset) < 0.02
                                      ? 'border-gray-600 bg-gray-300 font-bold text-black'
                                      : 'border-gray-300 bg-[#f0f0f0] hover:bg-[#e4e4e4] text-gray-700'
                                  }`}
                                >
                                  {preset}x
                                </button>
                              ))}
                            </div>
                          </div>

                          {/* Offset Y (Height) */}
                          <div className="pt-1.5 border-t border-gray-200">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="font-bold text-gray-700">
                                {language === 'pt' ? 'Altura (Y - Cima / Baixo):' : 'Height (Y - Up / Down):'}
                              </span>
                              <span className="font-mono text-gray-600 font-bold">{cfgOffsetY.toFixed(2)}</span>
                            </div>
                            <div className="flex items-center gap-1.5 mt-0.5">
                              <button
                                type="button"
                                onClick={() => setCfgOffsetY((v) => Math.round((v - 0.05) * 100) / 100)}
                                className="px-1.5 py-0.5 border border-gray-400 bg-[#f0f0f0] hover:bg-[#e4e4e4] text-[10px] font-bold cursor-pointer"
                              >
                                ▼
                              </button>
                              <input
                                type="range"
                                min="-2.5"
                                max="2.5"
                                step="0.02"
                                value={cfgOffsetY}
                                onChange={(e) => setCfgOffsetY(parseFloat(e.target.value) || 0)}
                                className="flex-1 accent-gray-700 cursor-pointer"
                              />
                              <button
                                type="button"
                                onClick={() => setCfgOffsetY((v) => Math.round((v + 0.05) * 100) / 100)}
                                className="px-1.5 py-0.5 border border-gray-400 bg-[#f0f0f0] hover:bg-[#e4e4e4] text-[10px] font-bold cursor-pointer"
                              >
                                ▲
                              </button>
                              <button
                                type="button"
                                onClick={() => setCfgOffsetY(0)}
                                className="text-[10px] text-[#0055b3] hover:underline px-0.5 cursor-pointer"
                              >
                                0
                              </button>
                            </div>
                          </div>

                          {/* Offset X & Z */}
                          <div className="grid grid-cols-2 gap-2 text-[10px] pt-1 border-t border-gray-100">
                            <div>
                              <div className="flex justify-between text-gray-700">
                                <span>{language === 'pt' ? 'Horiz. (X):' : 'Horiz. (X):'}</span>
                                <span className="font-mono font-bold">{cfgOffsetX.toFixed(2)}</span>
                              </div>
                              <div className="flex items-center gap-1 mt-0.5">
                                <input
                                  type="range"
                                  min="-2.0"
                                  max="2.0"
                                  step="0.05"
                                  value={cfgOffsetX}
                                  onChange={(e) => setCfgOffsetX(parseFloat(e.target.value) || 0)}
                                  className="flex-1 accent-gray-700"
                                />
                                <button
                                  type="button"
                                  onClick={() => setCfgOffsetX(0)}
                                  className="text-[9px] text-[#0055b3] hover:underline cursor-pointer"
                                >
                                  0
                                </button>
                              </div>
                            </div>
                            <div>
                              <div className="flex justify-between text-gray-700">
                                <span>{language === 'pt' ? 'Profund. (Z):' : 'Depth (Z):'}</span>
                                <span className="font-mono font-bold">{cfgOffsetZ.toFixed(2)}</span>
                              </div>
                              <div className="flex items-center gap-1 mt-0.5">
                                <input
                                  type="range"
                                  min="-2.0"
                                  max="2.0"
                                  step="0.05"
                                  value={cfgOffsetZ}
                                  onChange={(e) => setCfgOffsetZ(parseFloat(e.target.value) || 0)}
                                  className="flex-1 accent-gray-700"
                                />
                                <button
                                  type="button"
                                  onClick={() => setCfgOffsetZ(0)}
                                  className="text-[9px] text-[#0055b3] hover:underline cursor-pointer"
                                >
                                  0
                                </button>
                              </div>
                            </div>
                          </div>

                          {/* Rotation Y */}
                          <div className="pt-1.5 border-t border-gray-200">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="font-bold text-gray-700">
                                {language === 'pt' ? 'Giro (Y):' : 'Rotation (Y):'}
                              </span>
                              <span className="font-mono text-gray-600 font-bold">{cfgRotY}°</span>
                            </div>
                            <div className="flex items-center gap-1.5 mt-0.5">
                              <input
                                type="range"
                                min="-180"
                                max="180"
                                step="5"
                                value={cfgRotY}
                                onChange={(e) => setCfgRotY(parseInt(e.target.value) || 0)}
                                className="flex-1 accent-gray-700"
                              />
                              <div className="flex items-center gap-0.5">
                                {[0, 90, 180, -90].map((deg) => (
                                  <button
                                    key={deg}
                                    type="button"
                                    onClick={() => setCfgRotY(deg)}
                                    className={`px-1 py-0.5 border text-[9px] font-mono cursor-pointer ${
                                      cfgRotY === deg
                                        ? 'border-gray-600 bg-gray-300 font-bold text-black'
                                        : 'border-gray-300 bg-[#f0f0f0] hover:bg-[#e4e4e4] text-gray-700'
                                    }`}
                                  >
                                    {deg}°
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}

              {configItem.collection === 'games' && (
                <div>
                  <label className="block font-medium text-gray-700 mb-1">
                    {language === 'pt' ? 'Máximo de Jogadores:' : 'Max Players:'}
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="30"
                    value={configItem.maxPlayers ?? 8}
                    onChange={(e) =>
                      setConfigItem({
                        ...configItem,
                        maxPlayers: Math.max(1, parseInt(e.target.value) || 1),
                      })
                    }
                    className="w-24 border border-gray-400 px-2 py-1 outline-none focus:border-blue-600"
                  />
                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-gray-200">
                <button
                  type="button"
                  onClick={() => setConfigItem(null)}
                  className="px-4 py-1.5 border border-gray-300 text-gray-700 hover:bg-gray-100"
                >
                  {language === 'pt' ? 'Cancelar' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={isSavingConfig}
                  className="bg-[#0055b3] text-white px-4 py-1.5 font-bold hover:bg-[#004085] disabled:opacity-50"
                >
                  {isSavingConfig
                    ? language === 'pt' ? 'Salvando...' : 'Saving...'
                    : language === 'pt' ? 'Salvar Alterações' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
