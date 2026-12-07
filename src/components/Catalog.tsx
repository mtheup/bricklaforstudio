import { useState, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { db } from '../firebase';
import { collection, query, onSnapshot } from 'firebase/firestore';
import { Asset, UserProfile, buildHatMannequinAvatar, buildShirtV2MannequinAvatar } from '../types';
import { formatParts, isAssetOwned, isAssetPendingApproval, filterBadWords } from '../utils';
import { CreatorName } from './CreatorName';
import { useLanguage } from '../contexts/LanguageContext';
import { Avatar3D } from './Avatar3D';
import { Model3DViewer } from './Model3DViewer';

// Real sales count from the database
export const getAssetSalesCount = (asset: Asset): number => {
  return asset.sales || 0;
};

export function CatalogPage({ profile }: { profile: UserProfile | null }) {
  const { language } = useLanguage();
  const location = useLocation();
  const isMobileRoute = location.pathname.startsWith('/m/');
  const routePrefix = isMobileRoute ? '/m' : '';
  const [assets, setAssets] = useState<Asset[]>([]);
  const [filter, setFilter] = useState<'all' | 'admin' | 'top_selling' | 'free'>('all');
  const [subFilter, setSubFilter] = useState<'hat' | 'shirtv2' | 'tshirt' | 'face' | 'gear' | null>(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const itemsPerPage = 12;

  useEffect(() => {
    const q = query(collection(db, 'assets'));
    return onSnapshot(q, snap => {
      setAssets(snap.docs.map(d => ({ id: d.id, ...d.data() } as Asset)));
    });
  }, []);


  // 1. Apply primary filters & exclusions
  let filtered = assets.filter(a => {
    // Do not show items pending approval in catalog
    if (isAssetPendingApproval(a)) {
      return false;
    }
    // Hide item if it's off sale, set to hide, and user doesn't own it
    if (a.isOffSale && a.hideIfOffSaleAndNotOwned) {
      if (!isAssetOwned(profile, a)) {
        return false;
      }
    }
    return true;
  });

  // Apply search query
  if (search.trim() !== '') {
    filtered = filtered.filter(a => a.name.toLowerCase().includes(search.toLowerCase()) || a.sequentialId?.toString() === search.trim());
  }

  // Apply Category/type subFilter if set
  if (subFilter) {
    if (subFilter === 'tshirt') {
      filtered = filtered.filter(a => a.type === 'tshirt' || a.type === 'shirt');
    } else {
      filtered = filtered.filter(a => a.type === subFilter);
    }
  }

  // Apply Left-bar Top Menu filters & Sorts
  if (filter === 'admin') {
    filtered = filtered.filter(a => a.creatorId === 'SYSTEM' || a.creator?.toLowerCase().includes('system') || a.creator?.toLowerCase().includes('admin'));
  } else if (filter === 'free') {
    filtered = filtered.filter(a => a.price === 0);
  }

  // Apply primary sorting
  if (filter === 'top_selling') {
    filtered = [...filtered].sort((a, b) => getAssetSalesCount(b) - getAssetSalesCount(a));
  } else {
    // Default by best selling (most sold/best sold) as requested
    filtered = [...filtered].sort((a, b) => {
      const salesDiff = getAssetSalesCount(b) - getAssetSalesCount(a);
      if (salesDiff !== 0) return salesDiff;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }

  // FORCE OFF-SALE ITEMS TO THE END OF THE CATALOG AS REQUESTED
  filtered = [...filtered].sort((a, b) => {
    const offA = a.isOffSale ? 1 : 0;
    const offB = b.isOffSale ? 1 : 0;
    if (offA !== offB) return offA - offB; // Offsale (1) goes after Onsale (0)
    return 0; // maintain relative main sorting
  });

  // Pagination calculations matching Games component
  const totalPages = Math.ceil(filtered.length / itemsPerPage);
  const safeCurrentPage = Math.min(Math.max(1, page), Math.max(1, totalPages));

  useEffect(() => {
    if (page !== safeCurrentPage) {
      setPage(safeCurrentPage);
    }
  }, [safeCurrentPage, page]);

  useEffect(() => {
    setPage(1);
  }, [filter, subFilter, search]);

  const startIndex = (safeCurrentPage - 1) * itemsPerPage;
  const paginatedItems = filtered.slice(startIndex, startIndex + itemsPerPage);

  const handleSearchKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      setPage(1);
    }
  };

  return (
    <div className="space-y-6 font-sans select-none p-2">
      {/* Grey header matching sketch */}
      <div className="bg-[#eeeeee] border border-gray-400 px-4 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-inner">
         <span className="font-extrabold text-sm text-gray-800">{language === 'pt' ? 'Catálogo' : 'Catalog'}</span>
         <div className="flex items-center gap-2 flex-1 max-w-lg sm:justify-end">
           <input 
             type="text" 
             value={search} 
             onChange={e => setSearch(e.target.value)}
             onKeyDown={handleSearchKeyPress}
             placeholder={language === 'pt' ? 'Buscar itens...' : 'Search items...'}
             className="border border-gray-400 px-2 py-0.5 text-xs font-sans w-full bg-white text-gray-800 focus:ring-1 focus:ring-blue-400"
           />
           <button 
             onClick={() => setPage(1)}
             className="px-3 py-0.5 bg-white border border-gray-400 text-gray-800 text-xs font-bold shadow-sm hover:bg-gray-100 active:bg-gray-200"
           >
             {language === 'pt' ? 'Buscar' : 'Search'}
           </button>
         </div>
      </div>

      <div className="flex flex-col md:flex-row gap-6 items-start">
         {/* LEFT VERTICAL FILTER MENU: styled exactly as the sketch */}
         <div className="w-full md:w-44 shrink-0 bg-[#eeeeee] border border-gray-400 p-3 flex flex-col gap-4 font-sans text-xs">
            <div>
                <Link 
                  to={`${routePrefix}/parts`}
                  className="font-bold text-blue-600 hover:underline text-left block w-full text-[13px]"
                >
                  {language === 'pt' ? 'Comprar Partes' : 'Buy Parts'}
                </Link>
            </div>
            
            <div className="space-y-2">
              <span className="font-bold text-gray-600 block border-b border-gray-300 pb-0.5 uppercase tracking-wide text-[10px]">{language === 'pt' ? 'Navegar' : 'Browse'}</span>
              
              <div className="flex flex-col gap-1.5 pl-1">
                <button 
                  onClick={() => { setFilter('admin'); setSubFilter(null); setPage(1); }} 
                  className={`text-left hover:underline block ${filter === 'admin' ? 'font-bold text-blue-700' : 'text-blue-600'}`}
                >
                  {language === 'pt' ? 'Itens de Admins!' : 'Admins Items!'}
                </button>
                <button 
                  onClick={() => { setFilter('top_selling'); setSubFilter(null); setPage(1); }} 
                  className={`text-left hover:underline block ${filter === 'top_selling' ? 'font-bold text-blue-700' : 'text-blue-600'}`}
                >
                  {language === 'pt' ? 'Mais Vendidos' : 'Top Selling'}
                </button>
                <button 
                  onClick={() => { setFilter('free'); setSubFilter(null); setPage(1); }} 
                  className={`text-left hover:underline block ${filter === 'free' ? 'font-bold text-blue-700' : 'text-blue-600'}`}
                >
                  {language === 'pt' ? 'Grátis' : 'Free'}
                </button>
                
                {/* Categories subfilters header */}
                <div className="pt-2 text-[10px] font-bold text-gray-500 uppercase">{language === 'pt' ? 'Categorias' : 'Categories'}</div>
                <button 
                  onClick={() => { setFilter('all'); setSubFilter(null); setPage(1); }} 
                  className={`text-left hover:underline pl-1 block ${filter === 'all' && !subFilter ? 'font-bold text-blue-700' : 'text-blue-600'}`}
                >
                  - {language === 'pt' ? 'Tudo' : 'All'}
                </button>
                <button 
                  onClick={() => { setFilter('all'); setSubFilter('shirtv2'); setPage(1); }} 
                  className={`text-left hover:underline pl-1 block ${subFilter === 'shirtv2' ? 'font-bold text-blue-700' : 'text-blue-600'}`}
                >
                  - {language === 'pt' ? 'Camisas' : 'Shirts'}
                </button>
                <button 
                  onClick={() => { setFilter('all'); setSubFilter('tshirt'); setPage(1); }} 
                  className={`text-left hover:underline pl-1 block ${subFilter === 'tshirt' ? 'font-bold text-blue-700' : 'text-blue-600'}`}
                >
                  - T-Shirts
                </button>
                <button 
                  onClick={() => { setFilter('all'); setSubFilter('face'); setPage(1); }} 
                  className={`text-left hover:underline pl-1 block ${subFilter === 'face' ? 'font-bold text-blue-700' : 'text-blue-600'}`}
                >
                  - {language === 'pt' ? 'Rostos' : 'Faces'}
                </button>
                <button 
                  onClick={() => { setFilter('all'); setSubFilter('hat'); setPage(1); }} 
                  className={`text-left hover:underline pl-1 block ${subFilter === 'hat' ? 'font-bold text-blue-700' : 'text-blue-600'}`}
                >
                  - {language === 'pt' ? 'Chapéus' : 'Hats'}
                </button>
                <button 
                  onClick={() => { setFilter('all'); setSubFilter('gear'); setPage(1); }} 
                  className={`text-left hover:underline pl-1 block ${subFilter === 'gear' ? 'font-bold text-blue-700' : 'text-blue-600'}`}
                >
                  - {language === 'pt' ? 'Ferramentas' : 'Gear'}
                </button>
              </div>
            </div>
         </div>

         {/* RIGHT MAIN AREA */}
         <div className="flex-1 w-full space-y-1">
            {/* "Items" Banner matching Sketch header */}
            <div className="bg-[#333333] text-white px-4 py-1.5 text-xs font-bold font-sans uppercase tracking-wider relative" style={{ clipPath: 'polygon(0% 0%, 96% 0%, 100% 100%, 0% 100%)', width: '100.2%' }}>
               Items
            </div>

            {/* Gray box container for results matching Games component */}
            <div className="bg-[#eeeeee] border-b border-l border-r border-gray-400 p-4 relative pb-12 min-h-[520px] shadow-sm">
              {paginatedItems.length === 0 ? (
                <div className="text-center py-20 text-xs text-gray-500 italic">{language === 'pt' ? 'Nenhum item do catálogo corresponde aos critérios.' : 'No catalog items match current criteria.'}</div>
              ) : (
                /* Grid of items with borderless/normal layout and white aspect containers */
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-4 gap-6 p-1">
                  {paginatedItems.map(asset => {
                    const numberSold = getAssetSalesCount(asset);
                    const isHat = asset.type === 'hat';
                    const has3DModel = !!(asset.modelUrl || (asset.modelData && asset.modelData.length > 0));
                    return (
                      <div key={asset.id} className="flex flex-col text-left group">
                        {/* Aspect block in pure white, with no outer border on the card */}
                        <Link 
                          to={`${routePrefix}/catalog/${asset.sequentialId || asset.id}`} 
                          className="w-full aspect-square bg-white flex items-center justify-center mb-2 relative overflow-hidden transition-shadow hover:shadow"
                        >
                          {(isHat || asset.type === 'shirtv2') && asset.thumbnailUrl ? (
                            <img
                              src={asset.thumbnailUrl}
                              alt={asset.name}
                              className="w-full h-full object-contain group-hover:scale-105 transition-transform p-1"
                              loading="lazy"
                              referrerPolicy="no-referrer"
                            />
                          ) : isHat ? (
                            <div className="w-full h-full p-1 bg-transparent">
                              <Avatar3D 
                                avatar={buildHatMannequinAvatar(asset)} 
                                isInteractive={false} 
                              />
                            </div>
                          ) : asset.type === 'shirtv2' ? (
                            <div className="w-full h-full p-1 bg-transparent">
                              <Avatar3D
                                avatar={buildShirtV2MannequinAvatar(asset.imageUrl)}
                                isInteractive={false}
                              />
                            </div>
                          ) : has3DModel ? (
                            <div className="w-full h-full p-1 bg-transparent">
                              <Model3DViewer 
                                url={asset.modelUrl} 
                                blocks={asset.modelData} 
                                scale={asset.modelScale} 
                                offset={asset.modelOffset} 
                                rotation={asset.modelRotation} 
                                isInteractive={false} 
                                autoRotate={true} 
                                fallbackImage={asset.imageUrl} 
                              />
                            </div>
                          ) : (
                            <img 
                              src={asset.imageUrl || 'https://res.cloudinary.com/dpa0gyvup/image/upload/v1780000087/exampleunkown_q1ne2w.png'} 
                              alt={asset.name} 
                              className="max-h-full max-w-full object-contain group-hover:scale-105 transition-transform p-2" 
                              referrerPolicy="no-referrer"
                            />
                          )}
                          {!isHat && asset.modelData && asset.modelData.length > 0 && (
                            <div className="absolute top-1.5 right-1.5 bg-blue-500 text-white text-[7px] px-1.5 py-0.5 font-extrabold uppercase rounded-xs tracking-tight z-10">3D BLK</div>
                          )}
                          {!isHat && asset.modelUrl && (
                            <div className="absolute top-1.5 right-1.5 bg-green-500 text-white text-[7px] px-1.5 py-0.5 font-extrabold uppercase rounded-xs tracking-tight z-10">3D GLB</div>
                          )}
                        </Link>

                        {/* Text Metadata, styled with blue link labels and no framing card contours */}
                        <div className="space-y-0.5 px-0.5">
                          <Link 
                            to={`${routePrefix}/catalog/${asset.sequentialId || asset.id}`} 
                            className="text-blue-600 font-bold hover:underline text-[11px] leading-tight block truncate"
                          >
                            {filterBadWords(asset.name)}
                          </Link>
                          
                          <div className="text-[10px] text-gray-600 leading-snug">
                            <span>{language === 'pt' ? 'Criador: ' : 'Creator: '}</span>
                            <Link to={`${routePrefix}/user/${asset.creatorId}`} className="text-blue-600 font-bold hover:underline">
                              <CreatorName userId={asset.creatorId} fallback={asset.creator} />
                            </Link>
                          </div>

                          <div className="text-[10px] text-gray-500 leading-none pb-0.5">
                            {language === 'pt' ? 'Vendidos: ' : 'Number sold: '}{numberSold}
                          </div>

                          {/* Bold Red or Blue-Green Parts display */}
                          <div className="font-bold text-[10px] pt-0.5">
                            {asset.isOffSale ? (
                              <span className="text-red-600 uppercase font-extrabold tracking-tighter">{language === 'pt' ? 'FORA DE VENDA' : 'OFF SALE'}</span>
                            ) : (
                              <span className="text-green-600">
                                {asset.price === 0 ? (language === 'pt' ? 'P$ GRÁTIS' : 'P$ FREE') : `P$ ${formatParts(asset.price)}`}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Pagination footer matching Games component */}
              {totalPages > 1 && (
                <div className="absolute bottom-3 left-0 right-0 flex items-center justify-between px-6 text-xs font-bold text-gray-700 bg-[#e0e0e0] py-1 border-t border-gray-400">
                  <span className="text-[10px] text-gray-600 font-semibold">
                    {language === 'pt' ? 'Exibindo' : 'Showing'} {startIndex + 1}-{Math.min(startIndex + itemsPerPage, filtered.length)} {language === 'pt' ? 'de' : 'of'} {filtered.length}
                  </span>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={safeCurrentPage <= 1}
                      onClick={() => setPage(p => Math.max(1, p - 1))}
                      className="px-2 py-0.5 border border-gray-400 bg-white hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed text-[11px] rounded-xs cursor-pointer"
                    >
                      ◀ {language === 'pt' ? 'Anterior' : 'Prev'}
                    </button>

                    <div className="flex items-center gap-1.5">
                      {Array.from({ length: totalPages }).map((_, i) => (
                        <span 
                          key={i}
                          onClick={() => setPage(i + 1)}
                          className={`cursor-pointer px-1.5 py-0.5 text-[11px] rounded-xs ${
                            safeCurrentPage === i + 1 ? 'bg-blue-600 text-white font-bold' : 'hover:bg-gray-200 text-gray-800'
                          }`}
                        >
                          {i + 1}
                        </span>
                      ))}
                    </div>

                    <button
                      type="button"
                      disabled={safeCurrentPage >= totalPages}
                      onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                      className="px-2 py-0.5 border border-gray-400 bg-white hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed text-[11px] rounded-xs cursor-pointer"
                    >
                      {language === 'pt' ? 'Próximo' : 'Next'} ▶
                    </button>
                  </div>
                </div>
              )}
            </div>
         </div>
      </div>
    </div>
  );
}
