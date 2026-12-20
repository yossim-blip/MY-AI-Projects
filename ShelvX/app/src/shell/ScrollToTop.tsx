import { useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

/**
 * Opens every newly visited page at the top. Without it a page opened from a long, scrolled list starts
 * where the list was. Back and forward (POP) and changes that stay on the same path keep their position.
 */
export function ScrollToTop() {
  const { pathname } = useLocation();
  const type = useNavigationType();
  const last = useRef(pathname);
  useLayoutEffect(() => {
    if (pathname === last.current) return;
    last.current = pathname;
    if (type !== "POP") window.scrollTo(0, 0);
  }, [pathname, type]);
  return null;
}
