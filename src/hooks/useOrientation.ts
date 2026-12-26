import { useEffect, useState } from 'react';
import { detectTouchDevice } from '../runtime/globals';

export function usePortraitTouchWarning() {
  const [isPortraitTouch, setIsPortraitTouch] = useState(false);

  useEffect(() => {
    const isTouch = detectTouchDevice();
    if (!isTouch) {
      setIsPortraitTouch(false);
      return;
    }

    const check = () => {
      setIsPortraitTouch(window.innerHeight > window.innerWidth && window.innerWidth < 900);
    };

    check();
    window.addEventListener('resize', check);
    window.addEventListener('orientationchange', check);
    return () => {
      window.removeEventListener('resize', check);
      window.removeEventListener('orientationchange', check);
    };
  }, []);

  return isPortraitTouch;
}
