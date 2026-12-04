import { useEffect, useState } from 'react';

// EH Round 1 judge screen: the laptop layout from 1024 px wide; narrower
// screens stack. Follows resizing and turning a tablet, with no reload.
export const WIDE_SCREEN = '(min-width: 1024px)';

const query = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(WIDE_SCREEN) : null);

export const useWideScreen = (): boolean => {
  const [wide, setWide] = useState(() => query()?.matches ?? false);
  useEffect(() => {
    const mq = query();
    if (!mq) return undefined;
    const onChange = () => setWide(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return wide;
};
