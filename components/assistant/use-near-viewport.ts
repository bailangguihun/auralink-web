'use client';
import { useEffect, useRef, useState } from 'react';

export function useNearViewport<T extends HTMLElement>(eager = false) {
  const element = useRef<T>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const target = element.current;
    if (!target || eager || near) return;
    if (typeof IntersectionObserver === 'undefined') { setNear(true); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setNear(true); observer.disconnect(); }
    }, { root: target.closest('[data-page-scroll]'), rootMargin: '320px 0px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [eager, near]);
  return { element, near: eager || near };
}
