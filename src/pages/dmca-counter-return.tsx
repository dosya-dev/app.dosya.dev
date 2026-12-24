import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { siteOrigin } from '@/lib/site-origin';

/*
 * The way back to the counter-notice form on dosya.dev. Only a signed-in
 * account may send that form, so it links here when nobody is. This page lives
 * inside the signed-in layout: a signed-out visitor goes through login and
 * comes back to this exact path (lib/post-auth-path.ts), and from here to the
 * form with the same notice. It leads to that one page and nowhere else.
 */
export default function DmcaCounterReturnPage() {
  const [params] = useSearchParams();
  const notice = params.get('notice');

  useEffect(() => {
    window.location.replace(`${siteOrigin()}/dmca/counter/${notice ? `?notice=${encodeURIComponent(notice)}` : ''}`);
  }, [notice]);

  return null;
}
