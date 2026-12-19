import {matchPath} from 'react-router-dom';
import {Gift,ClipboardList,UserRound,MessageCircle,Sparkles,Layers,Heart} from 'lucide-react';

export const ngoNav=[
  ['Donations','/ngo',Gift],
  ['Requests','/ngo/requests',ClipboardList],
  ['Smart Matching','/ngo/smart-matching',Layers],
  ['Community Impact','/impact',Heart],
] as const;

export const ngoMobileNav=[
  ...ngoNav,
  ['Assistant','/ai',Sparkles],
  ['Chats','/chats',MessageCircle],
  ['Profile','/profile',UserRound],
] as const;

const ngoDetailRoutes=[
  '/ngo/grouped-demand','/ngo/smart-matching/*','/pickup','/distribution','/request','/review','/requests/:id',
  '/requests/:id/coordination','/pledge/:id','/commitment','/my-requests',
  '/confirm','/chats/:who','/ai/update','/notifications',
];

export function isNgoPage(path:string){
  const pathname=path.split(/[?#]/)[0];
  return [...ngoMobileNav.map(([,route])=>route),...ngoDetailRoutes].some(route=>matchPath(route,pathname));
}
