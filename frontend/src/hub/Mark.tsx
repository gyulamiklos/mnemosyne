/** The bust and the name: at the door, over home on a phone and over the page of a gathering. */
export const BRAND = 'Mnemosyne Hub'

export const Mark = () => <p className="flex items-center gap-2 text-link"><span aria-hidden="true" className="bust size-7 shrink-0" /><span className="word-mark tracking-tight">{BRAND}</span></p>
/** Alone on the page, and large. */
export const DoorMark = () => <><span aria-hidden="true" className="bust size-28 wide:size-72" /><span className="word-mark text-2xl tracking-tight wide:text-4xl">{BRAND}</span></>
