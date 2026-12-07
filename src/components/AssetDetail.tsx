import { useState, useEffect } from 'react';
import { useParams, Link, useNavigate, useLocation } from 'react-router-dom';
import { doc, onSnapshot, runTransaction, increment, arrayUnion, collection, query, limit, updateDoc, getDocs, where, serverTimestamp } from 'firebase/firestore';
import { db, auth, getActiveAuthUser, firestoreAddDoc } from '../firebase';
import { Asset, UserProfile, buildHatMannequinAvatar, buildShirtV2MannequinAvatar } from '../types';
import { getAssetSalesCount } from './Catalog';
import { formatParts, isAssetOwned, isAssetPendingApproval, filterBadWords, validateContentName } from '../utils';
import { AvatarDisplay } from './Avatar2D';
import { Avatar3D } from './Avatar3D';
import { Model3DViewer } from './Model3DViewer';
import { useLanguage } from '../contexts/LanguageContext';
import { CreatorName } from './CreatorName';

export function AssetDetailPage({ profile }: { profile: UserProfile | null }) {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const isMobileRoute = location.pathname.startsWith('/m/');
  const routePrefix = isMobileRoute ? '/m' : '';
  const { language, t } = useLanguage();
  const [asset, setAsset] = useState<Asset | null>(null);
  const [allAssets, setAllAssets] = useState<Asset[]>([]);
  const [loading, setLoading] = useState(true);
  const [purchasing, setPurchasing] = useState(false);

  const handleReport = async () => {
    if (!asset) return;
    const activeUser = getActiveAuthUser();
    if (!activeUser) {
      alert(language === 'pt' ? 'Faça login para denunciar um item.' : 'Please log in to report an item.');
      return;
    }
    const promptFn = (window as any).customPrompt || window.prompt;
    const reason = await promptFn(
      language === 'pt'
        ? `Qual o motivo da denúncia para o item "${asset.name}"?`
        : `What is the reason for reporting "${asset.name}"?`
    );
    if (!reason || !reason.trim()) return;

    try {
      await firestoreAddDoc('reports', {
        targetType: 'asset',
        targetId: asset.id,
        targetName: asset.name || '',
        category: 'Inappropriate Content / Behavior',
        details: reason.trim(),
        reporterId: activeUser.uid,
        reporterName: profile?.displayName || activeUser.displayName || 'User',
        createdAt: serverTimestamp(),
        status: 'pending'
      });
      alert(language === 'pt' ? 'Denúncia enviada com sucesso aos moderadores.' : 'Report submitted successfully to moderators.');
    } catch (err: any) {
      alert(language === 'pt' ? 'Falha ao enviar denúncia: ' + err.message : 'Failed to submit report: ' + err.message);
    }
  };

  useEffect(() => {
    if (!id) return;
    setLoading(true);

    const isNumeric = /^\d+$/.test(id);
    let unsubProduct: () => void = () => {};

    const loadAsset = async () => {
      try {
        if (isNumeric) {
          const q = query(collection(db, 'assets'), where('sequentialId', '==', parseInt(id, 10)), limit(1));
          const snap = await getDocs(q);
          if (!snap.empty) {
            const docSnap = snap.docs[0];
            setAsset({ id: docSnap.id, ...docSnap.data() } as Asset);
            setLoading(false);

            // Open actual listener
            unsubProduct = onSnapshot(doc(db, 'assets', docSnap.id), (updatedSnap) => {
              if (updatedSnap.exists()) {
                setAsset({ id: updatedSnap.id, ...updatedSnap.data() } as Asset);
              }
            });
          } else {
            setAsset(null);
            setLoading(false);
          }
        } else {
          unsubProduct = onSnapshot(doc(db, 'assets', id), (snapshot) => {
            if (snapshot.exists()) {
              const data = snapshot.data();
              setAsset({ id: snapshot.id, ...data } as Asset);
              if (data && data.sequentialId) {
                navigate(`${routePrefix}/catalog/${data.sequentialId}`, { replace: true });
              }
            } else {
              setAsset(null);
            }
            setLoading(false);
          });
        }
      } catch (err) {
        console.error("Error loading asset:", err);
        setLoading(false);
      }
    };

    loadAsset();
    return () => unsubProduct();
  }, [id]);

  // Load other items for the recommendations section
  useEffect(() => {
    const unsubList = onSnapshot(query(collection(db, 'assets'), limit(50)), snap => {
      setAllAssets(snap.docs.map(d => ({ id: d.id, ...d.data() } as Asset)));
    });
    return unsubList;
  }, []);

  const handlePurchase = async () => {
    if (!profile) {
      alert('Please log in first to buy items.');
      navigate(`${routePrefix}/login`);
      return;
    }
    if (!asset || !asset.id) return;

    if (isAssetOwned(profile, asset)) {
      alert(language === 'pt' ? 'Você já possui este item!' : 'You already own this item!');
      return;
    }

    if (profile.parts < asset.price) {
      alert(language === 'pt' ? `Partes insuficientes! Você precisa de ${asset.price} P$ mas só tem ${profile.parts} P$.` : `Insufficient parts! You need ${asset.price} P$ but only have ${profile.parts} P$.`);
      return;
    }

    if (!auth.currentUser) {
      alert(language === 'pt' ? 'Sua sessão expirou. Faça login novamente para comprar itens.' : 'Session expired. Please sign in again to buy items.');
      navigate(`${routePrefix}/login`);
      return;
    }

    setPurchasing(true);
    try {
      await runTransaction(db, async (transaction) => {
        const buyerRef = doc(db, 'users', profile.uid);
        const assetRef = doc(db, 'assets', asset.id!);

        const buyerDoc = await transaction.get(buyerRef);
        if (!buyerDoc.exists()) throw new Error("Buyer profile doesn't exist!");

        const freshAssetDoc = await transaction.get(assetRef);
        if (!freshAssetDoc.exists()) throw new Error(language === 'pt' ? "Item não encontrado!" : "Item not found!");
        const freshAsset = freshAssetDoc.data() as Asset;
        if (freshAsset.isOffSale || freshAsset.isModerated) {
          throw new Error(language === 'pt' ? "Este item não está disponível para venda." : "This item is no longer for sale.");
        }

        const buyerData = buyerDoc.data() as UserProfile;
        if ((buyerData.inventory || []).includes(asset.id!)) {
          throw new Error(language === 'pt' ? "Você já possui este item!" : "You already own this item!");
        }
        const livePrice = Math.max(0, Number(freshAsset.price) || 0);
        if ((buyerData.parts || 0) < livePrice) {
          throw new Error(language === 'pt' ? "Partes insuficientes!" : "Insufficient parts!");
        }

        const hasSeller =
          livePrice > 0 &&
          !!freshAsset.creatorId &&
          freshAsset.creatorId !== profile.uid &&
          freshAsset.creatorId !== 'SYSTEM';
        const sellerRef = hasSeller ? doc(db, 'users', freshAsset.creatorId) : null;
        const sellerDoc = sellerRef ? await transaction.get(sellerRef) : null;

        // 1. Deduct parts, add to inventory, and record assetId for Firestore rules atomicity check
        transaction.update(buyerRef, {
          parts: increment(-livePrice),
          inventory: arrayUnion(asset.id),
          lastPurchaseAssetId: asset.id
        });

        // 2. Increment sales count on the asset document
        transaction.update(assetRef, {
          sales: increment(1)
        });

        // 3. Pay creator (if seller exists and is valid)
        if (sellerRef && sellerDoc && sellerDoc.exists()) {
          transaction.update(sellerRef, {
            parts: increment(livePrice),
            lastSaleAssetId: asset.id
          });
        }
      });

      alert(`Successfully purchased ${asset.name}!`);
    } catch (err: any) {
      console.error(err);
      alert('Purchase failed: ' + err.message);
    } finally {
      setPurchasing(false);
    }
  };

  if (loading) {
    return (
      <div className="p-12 text-center text-xs font-bold text-gray-500 font-sans">
        Loading item details...
      </div>
    );
  }

  if (!asset) {
    return (
      <div className="p-12 text-center space-y-4 font-sans max-w-md mx-auto">
        <p className="text-sm font-bold text-gray-500">{language === 'pt' ? 'O item solicitado do catálogo não foi encontrado.' : 'The requested catalog item could not be found.'}</p>
        <Link to={`${routePrefix}/catalog`} className="text-blue-600 font-bold hover:underline text-xs block">&larr; {language === 'pt' ? 'Voltar ao Catálogo' : 'Back to Catalog'}</Link>
      </div>
    );
  }

  const isOwned = isAssetOwned(profile, asset);
  const typeLabels: Record<string, string> = {
    shirtv2: 'Shirt',
    tshirt: 'T-Shirt',
    shirt: 'T-Shirt',
    face: 'Face',
    hat: 'Hat',
    gear: 'Gear',
    other: 'Other'
  };

  const typeLabelsPt: Record<string, string> = {
    shirtv2: 'Camisa',
    tshirt: 'T-Shirt',
    shirt: 'T-Shirt',
    face: 'Rosto',
    hat: 'Chapéu',
    gear: 'Ferramenta',
    other: 'Outro'
  };

  const formattedDate = new Date(asset.createdAt).toLocaleDateString('en-US', {
    month: '2-digit',
    day: '2-digit',
    year: 'numeric'
  });

  const numberSold = getAssetSalesCount(asset);

  // Recommendations: up to 4 items of the exact same type, excluding current asset
  const isTShirt = asset.type === 'tshirt' || asset.type === 'shirt';
  const recommendations = allAssets
    .filter(a =>
      (isTShirt ? (a.type === 'tshirt' || a.type === 'shirt') : a.type === asset.type) &&
      a.id !== asset.id &&
      !isAssetPendingApproval(a) &&
      !(a.isOffSale && a.hideIfOffSaleAndNotOwned && !isAssetOwned(profile, a))
    )
    .slice(0, 4);

  return (
    <div className="space-y-6 select-none font-sans p-2">
      <div className="flex items-center gap-1 text-[11px]">
        <Link to={`${routePrefix}/catalog`} className="text-blue-600 hover:underline font-bold">&larr; Back to Catalog</Link>
      </div>

      {/* Main product wrapper container */}
      <div className="space-y-1 relative">
         {/* Name Banner Header with Slanted cut */}
         <div 
           className="bg-[#333333] text-white px-4 py-2 text-xs font-bold uppercase tracking-wider relative flex justify-between items-center"
           style={{ clipPath: 'polygon(0% 0%, 96% 0%, 100% 100%, 0% 100%)', width: '100.2%' }}
         >
            <span>{filterBadWords(asset.name)}</span>
         </div>

         {/* Light grey item info layout container */}
         <div className="bg-[#eeeeee] border-b border-l border-r border-[#666666]/30 p-4 rounded-b-sm">
            <div className="flex flex-col md:flex-row gap-6 items-start">
               
               {/* Left Block: Plain White Square Preview Box */}
               <div className="w-full md:w-[320px] aspect-square bg-white border border-gray-300 flex items-center justify-center relative shadow-sm shrink-0">
                  {asset.type === 'hat' ? (
                    <div className="w-full h-full p-2">
                      <Avatar3D 
                        avatar={buildHatMannequinAvatar(asset)} 
                        isInteractive={true} 
                      />
                    </div>
                  ) : asset.type === 'shirtv2' ? (
                    <div className="w-full h-full p-2">
                      <Avatar3D
                        avatar={buildShirtV2MannequinAvatar(asset.imageUrl)}
                        isInteractive={true}
                      />
                    </div>
                  ) : (asset.modelUrl || (asset.modelData && asset.modelData.length > 0)) ? (
                    <div className="w-full h-full p-2">
                      <Model3DViewer
                        url={asset.modelUrl}
                        blocks={asset.modelData}
                        scale={asset.modelScale}
                        offset={asset.modelOffset}
                        rotation={asset.modelRotation}
                        isInteractive={true}
                        autoRotate={true}
                        fallbackImage={asset.imageUrl}
                      />
                    </div>
                  ) : (
                    <img 
                      src={asset.imageUrl} 
                      alt={asset.name} 
                      className="max-h-full max-w-full object-contain p-6" 
                      referrerPolicy="no-referrer"
                    />
                  )}
                  {isOwned && (
                    <span className="absolute top-2 right-2 bg-green-600 text-white text-[8px] font-black px-1.5 py-0.5 rounded shadow">OWNED</span>
                  )}
               </div>

               {/* Right Block: Product Info and Purchase Options */}
               <div className="flex-1 space-y-4 text-xs font-sans text-gray-700 w-full">
                  <div>
                    <span className="text-gray-400 text-[10px] font-extrabold uppercase">{language === 'pt' ? typeLabelsPt[asset.type] || asset.type : typeLabels[asset.type] || asset.type}</span>
                  </div>

                  {/* Price P$ Display in Bold Green and Buy with P$ simulated button side-by-side */}
                  <div className="flex items-center gap-3">
                    {asset.isOffSale ? (
                      <span className="text-red-600 font-extrabold text-sm uppercase tracking-tight">
                        {t('catalog.offSale')}
                      </span>
                    ) : (
                      <span className="text-green-600 font-extrabold text-base tracking-tight">
                        {asset.price === 0 ? t('catalog.free') : `P$ ${formatParts(asset.price)}`}
                      </span>
                    )}
                    {isOwned ? (
                      <button 
                        disabled 
                        className="px-4 py-1.5 bg-[#eaeaea] text-gray-400 font-bold text-xs border border-gray-300 cursor-not-allowed uppercase"
                      >
                        {t('catalog.owned')}
                      </button>
                    ) : asset.isOffSale ? (
                      <button
                        disabled
                        className="px-4 py-1.5 bg-[#eaeaea] text-gray-400 font-bold text-xs border border-gray-300 cursor-not-allowed uppercase"
                      >
                        {t('catalog.offSale')}
                      </button>
                    ) : (
                      <button
                        onClick={handlePurchase}
                        disabled={purchasing}
                        className="px-4 py-1.5 bg-white border border-gray-400 text-gray-800 font-bold text-xs uppercase hover:bg-gray-100 active:bg-gray-200 cursor-pointer"
                      >
                        {purchasing ? t('catalog.buying') : t('catalog.buyBtn')}
                      </button>
                    )}
                  </div>

                  {/* Creator and statistics container, featuring creator avatar render next to data */}
                  <div className="flex gap-3 items-center pt-2 border-t border-gray-200">
                     {/* Creator Avatar render next to name as requested */}
                     <div className="w-14 h-14 bg-white border border-gray-300 flex items-center justify-center p-1 shadow-sm shrink-0 overflow-hidden">
                       <AvatarDisplay 
                         userId={asset.creatorId}
                         size="sm" 
                       />
                     </div>

                     <div className="space-y-0.5 text-[11px] leading-tight text-gray-600">
                        <div>
                           <span>{language === 'pt' ? 'Criador: ' : 'Creator: '}</span>
                           <Link to={`${routePrefix}/user/${asset.creatorId}`} className="text-blue-600 font-bold hover:underline">
                              <CreatorName userId={asset.creatorId} fallback={asset.creator} />
                           </Link>
                        </div>
                        <div>
                           <span>{language === 'pt' ? 'Criado em: ' : 'Created: '}</span>
                           <span className="font-semibold text-gray-800">{formattedDate}</span>
                        </div>
                        <div>
                           <span>{language === 'pt' ? 'Total vendido: ' : 'Total sold: '}</span>
                           <span className="font-semibold text-gray-800">{numberSold}</span>
                        </div>
                     </div>
                  </div>

                  {/* Detailed Description Box with Report! button */}
                  <div className="space-y-1 pt-2">
                     <span className="font-bold text-[11px] text-gray-700 block">{t('catalog.description')}</span>
                     <div className="border border-gray-300 bg-white p-3 min-h-[90px] shadow-inner rounded-sm whitespace-pre-wrap font-sans text-[11px] text-gray-800 leading-normal">
                        {asset.description ? filterBadWords(asset.description) : (language === 'pt' ? 'Nenhuma descrição fornecida.' : 'No description provided.')}
                     </div>
                     <div className="flex justify-end pr-0.5">
                        <button 
                          onClick={handleReport}
                          className="text-red-600 font-bold hover:underline text-[9px] uppercase cursor-pointer"
                        >
                          {t('catalog.report')}
                        </button>
                     </div>
                  </div>

                  {/* Creator Tools & Asset Administration Section */}
                  {profile && profile.uid === asset.creatorId && (
                    <CreatorSettingsBox 
                      asset={asset} 
                      onSave={async (updatedData) => {
                        try {
                          await updateDoc(doc(db, 'assets', asset.id!), updatedData);
                          alert(language === 'pt' ? 'Configurações de item salvas!' : 'Changes saved successfully!');
                        } catch (err: any) {
                          alert('Error saving options: ' + err.message);
                        }
                      }}
                    />
                  )}

               </div>
            </div>
         </div>
      </div>

      {/* Recommendations Segment Area styled exactly as Tab structure */}
      <div className="space-y-0.5 pt-4">
         {/* Recommendations Tab Header exactly as modeled */}
         <div className="flex items-end select-none">
            <div className="px-5 py-0.5 text-[10px] font-bold border-t border-l border-r border-gray-400 bg-[#eeeeee] rounded-t-lg z-10"
                 style={{ clipPath: 'polygon(8% 0%, 92% 0%, 100% 100%, 0% 100%)' }}>
               {language === 'pt' ? 'Recomendações' : 'Recommendations'}
            </div>
         </div>

         {/* Gray recommendations border-box */}
         <div className="border border-gray-400 p-4 bg-[#eeeeee] space-y-3">
            <p className="text-[11px] text-gray-600 italic">
               {language === 'pt' 
                 ? `Aqui estão alguns outros itens de ${typeLabelsPt[asset.type] || 'item'} que achamos que você pode gostar.` 
                 : `Here are some other ${typeLabels[asset.type] || 'item'}s that we think you might like.`}
            </p>

            {recommendations.length === 0 ? (
              <div className="text-xs text-gray-500 italic pt-2">{language === 'pt' ? 'Nenhum item recomendado deste tipo está disponível no momento.' : 'No recommended items of this type are available at the moment.'}</div>
            ) : (
              /* Borderless layout grid style matching catalog */
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 pt-1">
                 {recommendations.map(rec => {
                   const recSoldCount = getAssetSalesCount(rec);
                   return (
                     <div key={rec.id} className="flex flex-col text-left group">
                       {/* Pure white aspect preview square */}
                       <Link 
                         to={`${routePrefix}/catalog/${rec.sequentialId || rec.id}`}                         className="w-full aspect-square bg-white flex items-center justify-center p-1.5 mb-1.5 shadow-sm hover:shadow relative overflow-hidden"
                       >
                         {(rec.type === 'hat' || rec.type === 'shirtv2') && rec.thumbnailUrl ? (
                           <img src={rec.thumbnailUrl} className="w-full h-full object-contain group-hover:scale-105 transition-transform" alt={rec.name} loading="lazy" referrerPolicy="no-referrer" />
                         ) : rec.type === 'hat' ? (
                           <Avatar3D
                             avatar={buildHatMannequinAvatar(rec)}
                             isInteractive={false}
                           />
                         ) : rec.type === 'shirtv2' ? (
                           <Avatar3D
                             avatar={buildShirtV2MannequinAvatar(rec.imageUrl)}
                             isInteractive={false}
                           />
                         ) : (
                           <img src={rec.imageUrl} className="max-h-full max-w-full object-contain group-hover:scale-105 transition-transform" alt={rec.name} referrerPolicy="no-referrer" />
                         )}
                       </Link>

                       {/* borderless item detail text */}
                       <div className="space-y-0.5 px-0.5 select-none">
                         <Link 
                           to={`${routePrefix}/catalog/${rec.sequentialId || rec.id}`}                           className="text-blue-600 font-bold hover:underline text-[11px] leading-tight block truncate"
                         >
                           {rec.name}
                         </Link>
                         <div className="text-[10px] text-gray-600 leading-snug">
                           <span>{language === 'pt' ? 'Criador: ' : 'Creator: '}</span>
                           <Link to={`${routePrefix}/user/${rec.creatorId}`} className="text-blue-600 font-bold hover:underline">
                             <CreatorName userId={rec.creatorId} fallback={rec.creator} />
                           </Link>
                         </div>
                         <div className="text-[10px] text-gray-500 leading-none">
                           {language === 'pt' ? 'Total vendido: ' : 'Number sold: '}{recSoldCount}
                         </div>
                         {/* Bold Red Price Display */}
                         <div className="text-green-600 font-bold text-[10px] pt-0.5">
                           {rec.price === 0 ? (language === 'pt' ? 'P$ GRÁTIS' : 'P$ FREE') : `P$ ${formatParts(rec.price)}`}
                         </div>
                       </div>
                     </div>
                   );
                 })}
              </div>
            )}
         </div>
      </div>

    </div>
  );
}

function CreatorSettingsBox({ asset, onSave }: { asset: Asset; onSave: (data: Partial<Asset>) => Promise<void> }) {
  const { language } = useLanguage();
  const [nameVal, setNameVal] = useState(asset.name);
  const [descVal, setDescVal] = useState(asset.description || '');
  const [priceVal, setPriceVal] = useState(asset.price);
  const [offSale, setOffSale] = useState(!!asset.isOffSale);
  const [hideNotOwned, setHideNotOwned] = useState(!!asset.hideIfOffSaleAndNotOwned);
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (priceVal < 0) {
      alert("Price cannot be negative! / O preço não pode ser negativo!");
      return;
    }

    const rawName = nameVal.trim();
    if (!rawName) {
      alert(language === 'pt' ? 'O nome do item não pode ficar vazio!' : 'Item name cannot be empty!');
      return;
    }

    const nameError = await validateContentName(rawName, 50);
    if (nameError) {
      alert(language === 'pt' ? `Nome inválido ou inapropriado: ${nameError}` : `Invalid name: ${nameError}`);
      return;
    }

    setSaving(true);
    const cleanName = await filterBadWords(rawName);
    const cleanDesc = descVal.trim() ? await filterBadWords(descVal.trim()) : '';

    await onSave({
      name: cleanName,
      description: cleanDesc,
      price: Number(priceVal),
      isOffSale: offSale,
      hideIfOffSaleAndNotOwned: hideNotOwned
    });
    setSaving(false);
  };

  return (
    <div className="border border-dashed border-blue-400 bg-blue-50/50 p-4 rounded-sm space-y-3 mt-4">
      <div className="font-bold text-xs text-blue-900 border-b border-blue-200 pb-1 flex items-center justify-between">
        <span>⚙️ OWNER CONTROLS / CONTROLES DE CRIADOR</span>
        <span className="text-[9px] text-blue-600 bg-blue-100 px-1 py-0.5 font-bold uppercase">Configure</span>
      </div>

      <div className="space-y-2 text-[11px]">
        {/* Name input */}
        <div className="space-y-1">
          <label className="block text-[10px] font-bold uppercase text-gray-500">{language === 'pt' ? 'Nome do Item:' : 'Item Name:'}</label>
          <input 
            type="text" 
            value={nameVal} 
            onChange={e => setNameVal(e.target.value)}
            className="w-full border border-gray-400 p-1.5 rounded-sm text-xs bg-white text-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400"
          />
        </div>

        {/* Description input */}
        <div className="space-y-1">
          <label className="block text-[10px] font-bold uppercase text-gray-500">{language === 'pt' ? 'Descrição do Item:' : 'Item Description:'}</label>
          <textarea 
            value={descVal} 
            onChange={e => setDescVal(e.target.value)}
            className="w-full h-16 border border-gray-400 p-1.5 rounded-sm text-xs bg-white text-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400 resize-none"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px] pt-1">
        {/* Price Setter */}
        <div className="space-y-1">
          <label className="block text-[10px] font-bold uppercase text-gray-500">{language === 'pt' ? 'Preço (P$ Partes):' : 'Price (P$ Parts):'}</label>
          <input 
            type="number" 
            value={priceVal} 
            onChange={e => setPriceVal(Math.max(0, parseInt(e.target.value) || 0))}
            disabled={offSale}
            className={`w-full border p-1 rounded-sm text-xs bg-white text-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400 ${offSale ? 'opacity-50 cursor-not-allowed bg-gray-100' : 'border-gray-400'}`}
          />
        </div>

        {/* Options */}
        <div className="flex flex-col gap-2 justify-center pl-1">
          <label className="flex items-center gap-2 font-bold cursor-pointer text-gray-700">
            <input 
              type="checkbox" 
              checked={offSale} 
              onChange={e => {
                const checked = e.target.checked;
                setOffSale(checked);
              }}
              className="w-3.5 h-3.5"
            />
            <span>Set OFF SALE (Fora de Venda)</span>
          </label>

          <label className={`flex items-center gap-2 font-bold cursor-pointer text-gray-700 transition-opacity ${!offSale ? 'opacity-40 cursor-not-allowed' : ''}`}>
            <input 
              type="checkbox" 
              checked={hideNotOwned} 
              disabled={!offSale}
              onChange={e => setHideNotOwned(e.target.checked)}
              className="w-3.5 h-3.5"
            />
            <span>Hide if off sale and user doesn't own it</span>
          </label>
        </div>
      </div>

      <div className="flex justify-end pt-1">
        <button 
          onClick={handleSave}
          disabled={saving}
          className="px-5 py-1.5 bg-blue-600 hover:bg-blue-700 active:translate-y-px text-white font-bold text-[10px] uppercase shadow-sm cursor-pointer transition-all"
        >
          {saving ? 'Saving...' : 'Save Configuration'}
        </button>
      </div>
    </div>
  );
}

