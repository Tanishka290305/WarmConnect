import {matchPath} from 'react-router-dom';
import {Gift,ClipboardList,UserRound,MessageCircle,Sparkles,Layers,Heart} from 'lucide-react';

export const ngoNav=[
  ['Donations','/ngo',Gift],
  ['Requests','/ngo/requests',ClipboardList],
  ['Profile','/profile',UserRound],
  ['Chats','/chats',MessageCircle],
  ['AI Assistant','/ai',Sparkles],
  ['Grouped Demand','/ngo/grouped-demand',Layers],
  ['Community Impact','/impact',Heart],
] as const;

const ngoDetailRoutes=[
  '/pickup','/distribution','/request','/review','/requests/:id',
  '/requests/:id/coordination','/pledge/:id','/commitment','/my-requests',
  '/confirm','/chats/:who','/ai/update',
];

export function isNgoPage(path:string){
  const pathname=path.split(/[?#]/)[0];
  return [...ngoNav.map(([,route])=>route),...ngoDetailRoutes].some(route=>matchPath(route,pathname));
}
