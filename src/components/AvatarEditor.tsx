import React, { useState, useEffect } from 'react';
import { db } from '../firebase';
import { doc, updateDoc, collection, getDocs } from 'firebase/firestore';
import { UserProfile, Asset, Avatar as AvatarType, buildHatMannequinAvatar, buildShirtV2MannequinAvatar } from '../types';
import { AvatarDisplay } from './Avatar2D';
import { Avatar3D } from './Avatar3D';
import { Model3DViewer } from './Model3DViewer';
import { isAssetOwned } from '../utils';
import { useLanguage } from '../contexts/LanguageContext';
import { populateAssetCache } from '../services/assetService';
import appConfig from '../config/appConfig';

export function AvatarEditorPage({ profile, loading }: { profile: UserProfile | null; loading?: boolean }) {
  const { language } = useLanguage();

  // Initial local state with fallback
  const [avatar, setAvatar] = useState<AvatarType>(() => {
    let savedGuest: any = null;
    try {
      const raw = localStorage.getItem('brickla_guest_avatar');
      if (raw) savedGuest = JSON.parse(raw);
    } catch (e) {}
    const base = profile?.avatar || savedGuest || {
      headColor: '#E5E5E5',
      torsoColor: '#cc0000',
      legsColor: '#1B1B1B',
      hat: 'none',
      wornHats: []
    };
    return {
      headColor: base.headColor || '#E5E5E5',
      torsoColor: base.torsoColor || '#cc0000',
      legsColor: base.legsColor || '#1B1B1B',
      leftArmColor: base.leftArmColor || base.headColor || '#E5E5E5',
      rightArmColor: base.rightArmColor || base.headColor || '#E5E5E5',
      leftLegColor: base.leftLegColor || base.legsColor || '#1B1B1B',
      rightLegColor: base.rightLegColor || base.legsColor || '#1B1B1B',
      hat: base.hat || 'none',
      wornHats: Array.isArray(base.wornHats) ? base.wornHats : [],
      shirt: base.shirt || base.shirtId || '',
      shirtUrl: base.shirtUrl || '',
      tshirt: base.tshirt || base.tshirtId || '',
      tshirtId: base.tshirtId || base.tshirt || '',
      tshirtUrl: base.tshirtUrl || '',
      shirtV2: base.shirtV2 || base.shirtV2Id || '',
      shirtV2Id: base.shirtV2Id || base.shirtV2 || '',
      shirtV2Url: base.shirtV2Url || '',
      face: base.face || base.faceId || '',
      faceUrl: base.faceUrl || ''
    };
  });

  const [inventory, setInventory] = useState<Asset[]>([]);
  const [activeTab, setActiveTab] = useState<'hats' | 'shirtv2' | 'tshirts' | 'faces'>('hats');
  const [page, setPage] = useState(0);
  const [wornPage, setWornPage] = useState(0);
  const [colorPickerPart, setColorPickerPart] = useState<'head' | 'torso' | 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg' | null>(null);

  // Sync with profile if it updates
  useEffect(() => {
    if (profile?.avatar) {
      setAvatar({
        headColor: profile.avatar.headColor || '#E5E5E5',
        torsoColor: profile.avatar.torsoColor || '#cc0000',
        legsColor: profile.avatar.legsColor || '#1B1B1B',
        leftArmColor: profile.avatar.leftArmColor || profile.avatar.headColor || '#E5E5E5',
        rightArmColor: profile.avatar.rightArmColor || profile.avatar.headColor || '#E5E5E5',
        leftLegColor: profile.avatar.leftLegColor || profile.avatar.legsColor || '#1B1B1B',
        rightLegColor: profile.avatar.rightLegColor || profile.avatar.legsColor || '#1B1B1B',
        hat: profile.avatar.hat || 'none',
        wornHats: Array.isArray(profile.avatar.wornHats) ? profile.avatar.wornHats : [],
        shirt: profile.avatar.shirt || profile.avatar.shirtId || '',
        shirtUrl: profile.avatar.shirtUrl || '',
        tshirt: profile.avatar.tshirt || profile.avatar.tshirtId || '',
        tshirtId: profile.avatar.tshirtId || profile.avatar.tshirt || '',
        tshirtUrl: profile.avatar.tshirtUrl || '',
        shirtV2: profile.avatar.shirtV2 || profile.avatar.shirtV2Id || '',
        shirtV2Id: profile.avatar.shirtV2Id || profile.avatar.shirtV2 || '',
        shirtV2Url: profile.avatar.shirtV2Url || '',
        face: profile.avatar.face || profile.avatar.faceId || '',
        faceUrl: profile.avatar.faceUrl || ''
      });
    }
  }, [profile]);

  // Load owned assets from Firestore database
  useEffect(() => {
    const fetchInventory = async () => {
      try {
        const snap = await getDocs(collection(db, 'assets'));
        const allAssets = snap.docs.map(d => ({ id: d.id, ...d.data() } as Asset));
        populateAssetCache(allAssets);
        if (profile) {
          const owned = allAssets.filter(item => isAssetOwned(profile, item));
          setInventory(owned);
        } else {
          const freeItems = allAssets.filter(item => item.price === 0 && !item.isOffSale);
          setInventory(freeItems);
        }
      } catch (err) {
        console.error("Error loading inventory:", err);
      }
    };
    fetchInventory();
  }, [profile]);

  const handleSave = async () => {
    if (!profile) {
      try {
        localStorage.setItem('brickla_guest_avatar', JSON.stringify(avatar));
        alert(language === 'pt' ? 'Avatar salvo!' : 'Avatar saved!');
      } catch (e) {
        alert(language === 'pt' ? 'Faça login para salvar seu avatar na conta.' : 'Please log in to save your avatar.');
      }
      return;
    }
    try {
      await updateDoc(doc(db, 'users', profile.uid), { avatar });
      alert(language === 'pt' ? 'Avatar salvo com sucesso!' : 'Avatar saved!');
    } catch (err: any) {
      alert((language === 'pt' ? 'Erro ao salvar avatar: ' : 'Error saving avatar: ') + err.message);
    }
  };

  if (loading) {
    return (
      <div className="p-12 text-center text-xs font-bold text-gray-500 font-sans">
        {language === 'pt' ? 'Carregando Avatar...' : 'Loading Avatar...'}
      </div>
    );
  }

  const colors = [
    '#FFD700', '#FFD000', '#1B1B1B', '#3A5BA0', '#A3D100', '#FFFFFF', '#EF4444', '#3B82F6', 
    '#10B981', '#F97316', '#A855F7', '#635F52', '#000000', '#4A3728', '#8B4513'
  ];

  const handleColorChange = (part: string, color: string) => {
    const update: any = {};
    if (part === 'head') update.headColor = color;
    if (part === 'torso') update.torsoColor = color;
    if (part === 'leftArm') update.leftArmColor = color;
    if (part === 'rightArm') update.rightArmColor = color;
    if (part === 'leftLeg') {
      update.leftLegColor = color;
      update.legsColor = color;
    }
    if (part === 'rightLeg') {
      update.rightLegColor = color;
      update.legsColor = color;
    }
    setAvatar({ ...avatar, ...update });
  };

  const getPartLabel = (part: string) => {
    const labels: Record<string, string> = {
      head: language === 'pt' ? 'Cabeça' : 'Head',
      torso: language === 'pt' ? 'Tronco' : 'Torso',
      leftArm: language === 'pt' ? 'Braço Esquerdo' : 'Left Arm',
      rightArm: language === 'pt' ? 'Braço Direito' : 'Right Arm',
      leftLeg: language === 'pt' ? 'Perna Esquerda' : 'Left Leg',
      rightLeg: language === 'pt' ? 'Perna Direita' : 'Right Leg'
    };
    return labels[part] || part;
  };

  // Equiping item logic - stores strictly item IDs!
  const handleWearItem = (item: Asset) => {
    const itemId = item.id;
    if (!itemId) return;

    if (item.type === 'hat') {
      const currentHats = (avatar.wornHats || []).map((h: any) => typeof h === 'string' ? h : h.id).filter(Boolean);
      // Prevent duplicates
      if (currentHats.includes(itemId)) {
        alert(language === 'pt' ? 'Você já está vestindo este chapéu!' : 'You are already wearing this hat!');
        return;
      }
      // Check limit of 3 hats
      if (currentHats.length >= 3) {
        alert(
          language === 'pt' 
            ? 'Você já está juntando 3 chapéus! Remova um antes de vestir outro.' 
            : 'You are already combining 3 hats! Remove one before wearing another.'
        );
        return;
      }
      const updatedHats = [...currentHats, itemId];
      setAvatar({
        ...avatar,
        wornHats: updatedHats,
        hat: itemId
      });
    } else if (item.type === 'shirtv2') {
      setAvatar({
        ...avatar,
        shirtV2: itemId,
        shirtV2Id: itemId,
        shirtV2Url: item.imageUrl
      });
    } else if (item.type === 'tshirt' || item.type === 'shirt') {
      setAvatar({
        ...avatar,
        tshirt: itemId,
        tshirtId: itemId,
        tshirtUrl: item.imageUrl,
        shirt: '',
        shirtId: '',
        shirtUrl: ''
      });
    } else if (item.type === 'face') {
      setAvatar({
        ...avatar,
        face: itemId,
        faceId: itemId,
        faceUrl: item.imageUrl
      });
    }
  };

  // Removing item logic
  const handleRemoveWornItem = (wornId: string, type: 'hat' | 'shirtv2' | 'tshirt' | 'shirt' | 'face') => {
    if (type === 'hat') {
      const currentHats = (avatar.wornHats || []).map((h: any) => typeof h === 'string' ? h : h.id).filter(Boolean);
      const updatedHats = currentHats.filter(id => id !== wornId);
      setAvatar({
        ...avatar,
        wornHats: updatedHats,
        hat: updatedHats.length > 0 ? updatedHats[updatedHats.length - 1] : 'none'
      });
    } else if (type === 'shirtv2') {
      setAvatar({
        ...avatar,
        shirtV2: '',
        shirtV2Id: '',
        shirtV2Url: ''
      });
    } else if (type === 'tshirt' || type === 'shirt') {
      setAvatar({
        ...avatar,
        tshirt: '',
        tshirtId: '',
        tshirtUrl: '',
        shirt: '',
        shirtId: '',
        shirtUrl: ''
      });
    } else if (type === 'face') {
      setAvatar({
        ...avatar,
        face: '',
        faceId: '',
        faceUrl: appConfig.assets.defaultFaceUrl
      });
    }
  };

  // Filter owned inventory based on the selected tab
  const tabAssets = inventory.filter(a => {
    if (activeTab === 'hats') return a.type === 'hat';
    if (activeTab === 'shirtv2') return a.type === 'shirtv2';
    if (activeTab === 'tshirts') return a.type === 'tshirt' || a.type === 'shirt';
    if (activeTab === 'faces') return a.type === 'face';
    return false;
  });

  // pagination calculations for catalog grid
  const itemsPerPage = 8;
  const totalPages = Math.ceil(tabAssets.length / itemsPerPage) || 1;
  const pageItems = tabAssets.slice(page * itemsPerPage, (page + 1) * itemsPerPage);

  // Calculate currently worn items to display in the bottom grid
  const wornItems: { id: string; name: string; imageUrl: string; thumbnailUrl?: string; type: 'hat' | 'shirtv2' | 'tshirt' | 'shirt' | 'face'; asset?: Asset }[] = [];

  // Add hats by resolving IDs against inventory
  const wornHatIds = (avatar.wornHats || []).map((h: any) => typeof h === 'string' ? h : h.id).filter(Boolean);
  wornHatIds.forEach(hatId => {
    const matched = inventory.find(i => i.id === hatId || i.sequentialId?.toString() === hatId);
    wornItems.push({
      id: hatId,
      name: matched?.name || `Hat ${hatId}`,
      imageUrl: matched?.imageUrl || 'https://res.cloudinary.com/dpa0gyvup/image/upload/v1780000087/exampleunkown_q1ne2w.png',
      thumbnailUrl: matched?.thumbnailUrl,
      type: 'hat',
      asset: matched
    });
  });

  // Add shirtv2 (complete shirt)
  const shirtV2Id = avatar.shirtV2 || avatar.shirtV2Id;
  if (shirtV2Id || (avatar.shirtV2Url && avatar.shirtV2Url.length > 0)) {
    const matched = inventory.find(i => i.id === shirtV2Id || (i.imageUrl === avatar.shirtV2Url && i.type === 'shirtv2'));
    wornItems.push({
      id: matched?.id || shirtV2Id || 'equipped-shirtv2',
      name: matched?.name || (language === 'pt' ? 'Camisa Equipada' : 'Equipped Shirt'),
      imageUrl: matched?.imageUrl || avatar.shirtV2Url || '',
      thumbnailUrl: matched?.thumbnailUrl,
      type: 'shirtv2',
      asset: matched
    });
  }

  // Add tshirt (or legacy shirt)
  const tshirtId = avatar.tshirt || avatar.tshirtId;
  if (tshirtId || (avatar.tshirtUrl && avatar.tshirtUrl.length > 0)) {
    const matched = inventory.find(i => i.id === tshirtId || (i.imageUrl === avatar.tshirtUrl && (i.type === 'tshirt' || i.type === 'shirt')));
    wornItems.push({
      id: matched?.id || tshirtId || 'equipped-tshirt',
      name: matched?.name || (language === 'pt' ? 'T-Shirt Equipada' : 'Equipped T-Shirt'),
      imageUrl: matched?.imageUrl || avatar.tshirtUrl || '',
      type: 'tshirt'
    });
  } else {
    const shirtId = avatar.shirt || avatar.shirtId;
    if (shirtId || (avatar.shirtUrl && avatar.shirtUrl.length > 0)) {
      const matched = inventory.find(i => i.id === shirtId || (i.imageUrl === avatar.shirtUrl && (i.type === 'shirt' || i.type === 'tshirt')));
      wornItems.push({
        id: matched?.id || shirtId || 'equipped-shirt',
        name: matched?.name || (language === 'pt' ? 'T-Shirt Equipada' : 'Equipped T-Shirt'),
        imageUrl: matched?.imageUrl || avatar.shirtUrl || '',
        type: 'shirt'
      });
    }
  }

  // Add face by resolving ID or faceUrl
  const faceId = avatar.face || avatar.faceId;
  if (faceId || (avatar.faceUrl && avatar.faceUrl !== 'https://res.cloudinary.com/dpa0gyvup/image/upload/v1781719806/b4bth9zxlwbfm9cj9tu7.png')) {
    const matched = inventory.find(i => i.id === faceId || i.imageUrl === avatar.faceUrl && i.type === 'face');
    wornItems.push({
      id: matched?.id || faceId || 'equipped-face',
      name: matched?.name || (language === 'pt' ? 'Rosto Equipado' : 'Equipped Face'),
      imageUrl: matched?.imageUrl || avatar.faceUrl || '',
      type: 'face'
    });
  }

  // pagination for worn items
  const totalWornPages = Math.ceil(wornItems.length / itemsPerPage) || 1;
  const pageWornItems = wornItems.slice(wornPage * itemsPerPage, (wornPage + 1) * itemsPerPage);

  return (
    <div className="grid grid-cols-12 gap-8 p-2 max-w-5xl mx-auto">
      
      {/* LEFT COLUMN: 3D Preview, Character Colors & 2D Body Picker */}
      <div className="col-span-12 md:col-span-5 flex flex-col items-center">
        
        {/* 3D Preview Container */}
        <div className="w-full aspect-square bg-[#f3f4f6] border-2 border-gray-300 relative overflow-hidden shadow-inner">
          <AvatarDisplay avatar={avatar} size="full" allowToggle={true} />
        </div>

        {/* Cores do Avatar Section */}
        <div className="w-full mt-6 text-center">
          <h2 
            className="text-[22px] font-black text-black select-none tracking-tight"
            style={{ fontFamily: "'Comic Sans MS', 'Chalkboard SE', 'Comic Neue', sans-serif" }}
          >
            Cores do Avatar
          </h2>
          <p 
            className="text-[13px] font-black text-black mt-1 select-none"
            style={{ fontFamily: "'Comic Sans MS', 'Chalkboard SE', 'Comic Neue', sans-serif" }}
          >
            Clique para mudar a cor!
          </p>

          {/* Interactive 2D Blocky Figure representation */}
          <div className="relative flex flex-col items-center mt-5 select-none w-full max-w-[240px] mx-auto">
            
            {/* Head block */}
            <button
              onClick={() => setColorPickerPart(colorPickerPart === 'head' ? null : 'head')}
              className="w-11 h-11 border-[1.5px] border-gray-400 rounded-sm hover:brightness-95 active:scale-95 transition-all shadow-sm focus:outline-none mb-1.5"
              style={{ backgroundColor: avatar.headColor || '#E5E5E5' }}
              title={getPartLabel('head')}
            />

            {/* Torso + Arms Row */}
            <div className="flex justify-center items-stretch h-24 w-full">
              {/* Left Arm block */}
              <button
                onClick={() => setColorPickerPart(colorPickerPart === 'leftArm' ? null : 'leftArm')}
                className="w-8 border-[1.5px] border-gray-400 rounded-sm hover:brightness-95 active:scale-95 transition-all shadow-sm focus:outline-none"
                style={{ backgroundColor: avatar.leftArmColor || '#E5E5E5' }}
                title={getPartLabel('leftArm')}
              />

              {/* Torso block */}
              <button
                onClick={() => setColorPickerPart(colorPickerPart === 'torso' ? null : 'torso')}
                className="w-20 border-[1.5px] border-gray-400 rounded-sm mx-1.5 hover:brightness-95 active:scale-95 transition-all shadow-sm focus:outline-none"
                style={{ backgroundColor: avatar.torsoColor || '#cc0000' }}
                title={getPartLabel('torso')}
              />

              {/* Right Arm block */}
              <button
                onClick={() => setColorPickerPart(colorPickerPart === 'rightArm' ? null : 'rightArm')}
                className="w-8 border-[1.5px] border-gray-400 rounded-sm hover:brightness-95 active:scale-95 transition-all shadow-sm focus:outline-none"
                style={{ backgroundColor: avatar.rightArmColor || '#E5E5E5' }}
                title={getPartLabel('rightArm')}
              />
            </div>

            {/* Legs Row */}
            <div className="flex justify-center h-24 w-full mt-1.5">
              {/* Left Leg block */}
              <button
                onClick={() => setColorPickerPart(colorPickerPart === 'leftLeg' ? null : 'leftLeg')}
                className="w-[37px] border-[1.5px] border-gray-400 rounded-sm hover:brightness-95 active:scale-95 transition-all shadow-sm focus:outline-none"
                style={{ backgroundColor: avatar.leftLegColor || '#1B1B1B' }}
                title={getPartLabel('leftLeg')}
              />
              <div className="w-[6px]" /> {/* spacing gap between legs */}
              {/* Right Leg block */}
              <button
                onClick={() => setColorPickerPart(colorPickerPart === 'rightLeg' ? null : 'rightLeg')}
                className="w-[37px] border-[1.5px] border-gray-400 rounded-sm hover:brightness-95 active:scale-95 transition-all shadow-sm focus:outline-none"
                style={{ backgroundColor: avatar.rightLegColor || '#1B1B1B' }}
                title={getPartLabel('rightLeg')}
              />
            </div>

            {/* Absolute Popover floating Color Menu dropdown */}
            {colorPickerPart && (
              <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-[#fcfcfc] border-2 border-gray-400 p-3 shadow-2xl rounded-md z-50 w-56 animate-fade-in">
                <div className="flex justify-between items-center border-b border-gray-200 pb-1.5 mb-2.5">
                  <span 
                    className="text-xs font-black uppercase text-gray-800 tracking-tight"
                    style={{ fontFamily: "'Comic Sans MS', sans-serif" }}
                  >
                    {getPartLabel(colorPickerPart)}
                  </span>
                  <button 
                    onClick={() => setColorPickerPart(null)} 
                    className="text-gray-500 hover:text-black font-extrabold text-sm px-1.5"
                  >
                    ✕
                  </button>
                </div>
                <div className="grid grid-cols-5 gap-2">
                  {colors.map(color => (
                    <button
                      key={color}
                      onClick={() => {
                        handleColorChange(colorPickerPart, color);
                        setColorPickerPart(null);
                      }}
                      className="w-8 h-8 rounded-sm border border-gray-300 hover:scale-110 active:scale-90 transition-transform cursor-pointer shadow-inner"
                      style={{ backgroundColor: color }}
                      title={color}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* RIGHT COLUMN: Tab bar selector, available catalog items, current items worn grids */}
      <div className="col-span-12 md:col-span-7 flex flex-col">
        
        {/* Save button exactly as pictured "Salvar!" in green Comic Sans */}
        <div className="flex justify-end pr-4 mb-3">
          <button 
            onClick={handleSave} 
            className="text-[26px] font-black text-[#2e7d32] hover:scale-105 active:scale-95 transition-transform select-none cursor-pointer" 
            style={{ fontFamily: "'Comic Sans MS', 'Chalkboard SE', 'Comic Neue', sans-serif" }}
          >
            Salvar!
          </button>
        </div>

        {/* Tab Header bar: "Chapéus | Camisas | T-Shirts | Rostos" */}
        <div 
          className="flex flex-wrap justify-center items-center gap-1.5 text-lg font-black text-blue-700 select-none mb-4"
          style={{ fontFamily: "'Comic Sans MS', 'Chalkboard SE', 'Comic Neue', sans-serif" }}
        >
          <button 
            onClick={() => { setActiveTab('hats'); setPage(0); }} 
            className={`hover:underline cursor-pointer ${activeTab === 'hats' ? 'underline font-extrabold text-blue-900' : ''}`}
          >
            {language === 'pt' ? 'Chapéus' : 'Hats'}
          </button>
          <span className="text-black font-normal">|</span>
          <button 
            onClick={() => { setActiveTab('shirtv2'); setPage(0); }} 
            className={`hover:underline cursor-pointer ${activeTab === 'shirtv2' ? 'underline font-extrabold text-blue-900' : ''}`}
          >
            {language === 'pt' ? 'Camisas' : 'Shirts'}
          </button>
          <span className="text-black font-normal">|</span>
          <button 
            onClick={() => { setActiveTab('tshirts'); setPage(0); }} 
            className={`hover:underline cursor-pointer ${activeTab === 'tshirts' ? 'underline font-extrabold text-blue-900' : ''}`}
          >
            T-Shirts
          </button>
          <span className="text-black font-normal">|</span>
          <button 
            onClick={() => { setActiveTab('faces'); setPage(0); }} 
            className={`hover:underline cursor-pointer ${activeTab === 'faces' ? 'underline font-extrabold text-blue-900' : ''}`}
          >
            {language === 'pt' ? 'Rostos' : 'Faces'}
          </button>
        </div>

          {/* Top Grid of Catalog items */}
        <div className="grid grid-cols-4 gap-x-3 gap-y-4">
          {pageItems.map((item) => (
            <div key={item.id} className="flex flex-col items-center relative group">
              {item.type === 'hat' ? (
                <div className="w-full aspect-square relative flex items-center justify-center overflow-hidden bg-white border border-gray-300 rounded-sm">
                  {item.thumbnailUrl ? (
                    <img
                      src={item.thumbnailUrl}
                      className="w-full h-full object-contain p-1 pointer-events-none select-none"
                      alt={item.name}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                    />
                  ) : item.modelUrl || (item.modelData && item.modelData.length > 0) ? (
                    <Avatar3D 
                      avatar={buildHatMannequinAvatar(item)} 
                      isInteractive={false} 
                    />
                  ) : (
                    <img 
                      src={item.imageUrl || appConfig.assets.defaultAvatarPlaceholder} 
                      className="w-full h-full object-contain p-1 pointer-events-none select-none" 
                      alt={item.name}
                    />
                  )}

                  {/* Top-Right gloss "Vestir" button */}
                  <button
                    onClick={() => handleWearItem(item)}
                    className="absolute top-1.5 right-1.5 bg-gradient-to-b from-blue-500 to-blue-700 text-white font-extrabold text-[8px] tracking-wide px-1.5 py-0.5 rounded border border-blue-800 shadow-md hover:from-blue-400 hover:to-blue-600 active:scale-95 cursor-pointer uppercase select-none transition-all z-10"
                  >
                    Vestir
                  </button>
                </div>
              ) : item.type === 'shirtv2' ? (
                <div className="w-full aspect-square bg-white border border-gray-300 relative rounded-sm shadow-sm hover:shadow-md transition-shadow flex items-center justify-center overflow-hidden">
                  {item.thumbnailUrl ? (
                    <img
                      src={item.thumbnailUrl}
                      className="w-full h-full object-contain p-1 pointer-events-none select-none"
                      alt={item.name}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <Avatar3D
                      avatar={buildShirtV2MannequinAvatar(item.imageUrl)}
                      isInteractive={false}
                    />
                  )}
                  {/* Top-Right gloss "Vestir" button */}
                  <button
                    onClick={() => handleWearItem(item)}
                    className="absolute top-1.5 right-1.5 bg-gradient-to-b from-blue-500 to-blue-700 text-white font-extrabold text-[8px] tracking-wide px-1.5 py-0.5 rounded border border-blue-800 shadow-md hover:from-blue-400 hover:to-blue-600 active:scale-95 cursor-pointer uppercase select-none transition-all z-10"
                  >
                    Vestir
                  </button>
                </div>
              ) : (
                <div className="w-full aspect-square bg-white border border-gray-300 relative rounded-sm shadow-sm hover:shadow-md transition-shadow p-1.5 flex items-center justify-center overflow-hidden">
                  {item.modelUrl || (item.modelData && item.modelData.length > 0) ? (
                    <Model3DViewer
                      url={item.modelUrl}
                      blocks={item.modelData}
                      scale={item.modelScale}
                      offset={item.modelOffset}
                      rotation={item.modelRotation}
                      isInteractive={false}
                      autoRotate={true}
                      fallbackImage={item.imageUrl}
                    />
                  ) : (
                    <img 
                      src={item.imageUrl || appConfig.assets.defaultAvatarPlaceholder} 
                      className="max-w-full max-h-full object-contain pointer-events-none select-none" 
                      alt={item.name}
                    />
                  )}

                  {/* Top-Right gloss "Vestir" button */}
                  <button
                    onClick={() => handleWearItem(item)}
                    className="absolute top-1.5 right-1.5 bg-gradient-to-b from-blue-500 to-blue-700 text-white font-extrabold text-[8px] tracking-wide px-1.5 py-0.5 rounded border border-blue-800 shadow-md hover:from-blue-400 hover:to-blue-600 active:scale-95 cursor-pointer uppercase select-none transition-all z-10"
                  >
                    Vestir
                  </button>
                </div>
              )}

              {/* Comic style centered blue label */}
              <span 
                className="text-[15px] md:text-[16px] font-black text-blue-700 mt-1.5 text-center truncate w-full px-1"
                style={{ fontFamily: "'Comic Sans MS', 'Chalkboard SE', 'Comic Neue', sans-serif" }}
              >
                {item.name}
              </span>
            </div>
          ))}
        </div>

        {/* Top Grid Pagination */}
        <div 
          className="flex justify-center items-center gap-1.5 mt-5 mb-6 text-sm font-black text-black select-none"
          style={{ fontFamily: "'Comic Sans MS', 'Chalkboard SE', 'Comic Neue', sans-serif" }}
        >
          {Array.from({ length: totalPages }).map((_, i) => (
            <React.Fragment key={i}>
              <button 
                onClick={() => setPage(i)} 
                className={`hover:underline cursor-pointer ${page === i ? 'underline text-blue-700 font-extrabold scale-110' : 'text-gray-500'}`}
              >
                {i + 1}
              </button>
              {i < totalPages - 1 && <span className="text-gray-400">,</span>}
            </React.Fragment>
          ))}
        </div>

        {/* Thick divider exactly as in image */}
        <hr className="border-t-[3.5px] border-gray-300 w-full mb-6" />

        {/* "Atualmente vestindo" Title Section */}
        <h2 
          className="text-2xl font-black text-black select-none mb-4"
          style={{ fontFamily: "'Comic Sans MS', 'Chalkboard SE', 'Comic Neue', sans-serif" }}
        >
          Atualmente vestindo
        </h2>

        {/* Bottom Grid of Currently Worn items */}
        <div className="grid grid-cols-4 gap-x-3 gap-y-4">
          {pageWornItems.map((item) => (
            <div key={item.id} className="flex flex-col items-center relative">
              {item.type === 'hat' ? (
                <div className="w-full aspect-square relative flex items-center justify-center overflow-hidden bg-white border border-gray-300 rounded-sm">
                  {(item.thumbnailUrl || item.asset?.thumbnailUrl) ? (
                    <img
                      src={item.thumbnailUrl || item.asset?.thumbnailUrl}
                      className="w-full h-full object-contain p-1 pointer-events-none select-none"
                      alt={item.name}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                    />
                  ) : item.asset && (item.asset.modelUrl || (item.asset.modelData && item.asset.modelData.length > 0)) ? (
                    <Avatar3D
                      avatar={buildHatMannequinAvatar(item.asset)}
                      isInteractive={false}
                    />
                  ) : (
                    <img 
                      src={item.imageUrl || 'https://res.cloudinary.com/dpa0gyvup/image/upload/v1780000087/exampleunkown_q1ne2w.png'} 
                      className="w-full h-full object-cover pointer-events-none select-none" 
                      alt={item.name}
                    />
                  )}

                  {/* Top-Right "Remover" button */}
                  <button
                    onClick={() => handleRemoveWornItem(item.id, item.type)}
                    className="absolute top-1.5 right-1.5 bg-gradient-to-b from-blue-500 to-blue-700 text-white font-extrabold text-[8px] tracking-wide px-1.5 py-0.5 rounded border border-blue-800 shadow-md hover:from-red-500 hover:to-red-700 hover:border-red-800 active:scale-95 cursor-pointer uppercase select-none transition-all z-10"
                  >
                    Remover
                  </button>
                </div>
              ) : item.type === 'shirtv2' ? (
                <div className="w-full aspect-square bg-white border border-gray-300 relative rounded-sm shadow-sm flex items-center justify-center overflow-hidden">
                  {(item.thumbnailUrl || item.asset?.thumbnailUrl) ? (
                    <img
                      src={item.thumbnailUrl || item.asset?.thumbnailUrl}
                      className="w-full h-full object-contain p-1 pointer-events-none select-none"
                      alt={item.name}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <Avatar3D
                      avatar={buildShirtV2MannequinAvatar(item.imageUrl)}
                      isInteractive={false}
                    />
                  )}
                  {/* Top-Right "Remover" button */}
                  <button
                    onClick={() => handleRemoveWornItem(item.id, item.type)}
                    className="absolute top-1.5 right-1.5 bg-gradient-to-b from-blue-500 to-blue-700 text-white font-extrabold text-[8px] tracking-wide px-1.5 py-0.5 rounded border border-blue-800 shadow-md hover:from-red-500 hover:to-red-700 hover:border-red-800 active:scale-95 cursor-pointer uppercase select-none transition-all z-10"
                  >
                    Remover
                  </button>
                </div>
              ) : (
                <div className="w-full aspect-square bg-transparent border border-gray-300 relative rounded-sm shadow-sm p-1.5 flex items-center justify-center">
                  {/* Center worn item image */}
                  <img 
                    src={item.imageUrl || 'https://res.cloudinary.com/dpa0gyvup/image/upload/v1780000087/exampleunkown_q1ne2w.png'} 
                    className="max-w-full max-h-full object-contain pointer-events-none select-none" 
                    alt={item.name}
                  />

                  {/* Top-Right "Remover" button */}
                  <button
                    onClick={() => handleRemoveWornItem(item.id, item.type)}
                    className="absolute top-1.5 right-1.5 bg-gradient-to-b from-blue-500 to-blue-700 text-white font-extrabold text-[8px] tracking-wide px-1.5 py-0.5 rounded border border-blue-800 shadow-md hover:from-red-500 hover:to-red-700 hover:border-red-800 active:scale-95 cursor-pointer uppercase select-none transition-all"
                  >
                    Remover
                  </button>
                </div>
              )}

              {/* Comic style label under card */}
              <span 
                className="text-[15px] md:text-[16px] font-black text-blue-700 mt-1.5 text-center truncate w-full px-1"
                style={{ fontFamily: "'Comic Sans MS', 'Chalkboard SE', 'Comic Neue', sans-serif" }}
              >
                {item.name}
              </span>
            </div>
          ))}
        </div>

        {/* Bottom Grid Pagination exactly matching 1, 2 layout styling */}
        <div 
          className="flex justify-center items-center gap-1.5 mt-5 text-sm font-black text-black select-none"
          style={{ fontFamily: "'Comic Sans MS', 'Chalkboard SE', 'Comic Neue', sans-serif" }}
        >
          {Array.from({ length: totalWornPages }).map((_, i) => (
            <React.Fragment key={i}>
              <button 
                onClick={() => setWornPage(i)} 
                className={`hover:underline cursor-pointer ${wornPage === i ? 'underline text-blue-700 font-extrabold scale-110' : 'text-gray-500'}`}
              >
                {i + 1}
              </button>
              {i < totalWornPages - 1 && <span className="text-gray-400">,</span>}
            </React.Fragment>
          ))}
          {/* Static design touch matching image if only 1 page exists */}
          {totalWornPages === 1 && (
            <>
              <span className="text-gray-400">,</span>
              <span className="text-gray-450 hover:underline cursor-not-allowed">2</span>
            </>
          )}
        </div>

      </div>
    </div>
  );
}
