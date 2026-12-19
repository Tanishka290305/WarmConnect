import {useEffect, useId, useRef, type ReactNode} from 'react';
import {X} from 'lucide-react';

export function OfferSheet({title, close, children}: {title:string; close:()=>void; children:ReactNode}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog ref={dialog} className="ngo-offer-sheet" aria-labelledby={heading}
    onCancel={event => {event.preventDefault(); close();}}
    onClick={event => {if (event.target === event.currentTarget) close();}}>
    <div className="stack">
      <div className="ngo-request-bar"><h2 id={heading}>{title}</h2>
        <button type="button" className="back" aria-label="Close" onClick={close}><X size={20}/></button>
      </div>
      {children}
    </div>
  </dialog>;
}
